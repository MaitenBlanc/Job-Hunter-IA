import { analyzeJob, analyzeJobsBatch } from "../analyzer.js";
import { MAX_REQUIRED_YEARS } from "../filters/job-filter.js";
import { sleep } from "../lib/http.js";
import type { JobAnalysis } from "../schema.js";
import type { RawJob, RunState } from "../types.js";

const DELAY_MS = 4500;
const MIN_SCORE = 65;
export const BATCH_SIZE = 9;

function classifyApiError(err: unknown): {
  type: "quota" | "unavailable" | "auth" | "other";
  message: string;
} {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;

  if (status === 401 || status === 403 || msg.includes("API_KEY_INVALID")) {
    return {
      type: "auth",
      message: "La GEMINI_API_KEY es inválida o no tiene permisos.",
    };
  }
  if (
    status === 429 ||
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED")
  ) {
    return {
      type: "quota",
      message:
        "Se agotó la cuota gratuita de Gemini (429). Búsqueda pausada por 60 minutos.",
    };
  }
  if (status === 503 || msg.includes("503") || msg.includes("UNAVAILABLE")) {
    return {
      type: "unavailable",
      message:
        "Gemini está saturado temporalmente (503). Búsqueda pausada por 2 minutos.",
    };
  }
  return { type: "other", message: msg };
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const info = classifyApiError(err);
      if (
        (info.type === "quota" || info.type === "unavailable") &&
        attempt < maxRetries
      ) {
        await sleep(attempt * 10_000);
        continue;
      }
      throw err;
    }
  }
  throw new Error("Se agotaron los reintentos");
}

function applyApiBlock(state: RunState, err: unknown): boolean {
  const info = classifyApiError(err);
  if (info.type === "quota") {
    state.blockedUntil = new Date(Date.now() + 60 * 60_000).toISOString();
    state.blockReason = info.message;
    console.warn(info.message);
    return true;
  }
  if (info.type === "unavailable") {
    state.blockedUntil = new Date(Date.now() + 2 * 60_000).toISOString();
    state.blockReason = info.message;
    console.warn(info.message);
    return true;
  }
  if (info.type === "auth") {
    state.blockedUntil = new Date(Date.now() + 60 * 60_000).toISOString();
    state.blockReason = info.message;
    console.error(info.message);
    return true;
  }
  return false;
}

function recordAnalysisResult(
  job: RawJob,
  analysis: JobAnalysis,
  seenIds: Set<string>,
  matches: Array<{ job: RawJob; analysis: JobAnalysis }>,
): void {
  seenIds.add(job.id);

  const tooMuchExperience =
    analysis.seniority === "senior" ||
    (analysis.minYearsExperience !== null &&
      analysis.minYearsExperience > MAX_REQUIRED_YEARS);

  const isMatch =
    !tooMuchExperience &&
    analysis.shouldApply &&
    analysis.matchScore >= MIN_SCORE;
  console.log(
    `   -> ${isMatch ? "MATCH" : "DESCARTADA"} | ${analysis.matchScore}/100 (${analysis.seniority}, inglés: ${analysis.englishLevel}) | ${analysis.reason}`,
  );

  if (isMatch) {
    matches.push({ job, analysis });
  }
}

export async function analyzeEligibleJobs(params: {
  eligible: RawJob[];
  state: RunState;
  seenIds: Set<string>;
  dailyCallLimit: number;
  onJobAnalyzed?: (jobId: string) => void;
}): Promise<{
  matches: Array<{ job: RawJob; analysis: JobAnalysis }>;
  analyzed: number;
}> {
  const { eligible, state, seenIds, dailyCallLimit, onJobAnalyzed } = params;
  const matches: Array<{ job: RawJob; analysis: JobAnalysis }> = [];
  let analyzed = 0;

  const commitAnalysis = (job: RawJob, analysis: JobAnalysis) => {
    analyzed += 1;
    onJobAnalyzed?.(job.id);
    recordAnalysisResult(job, analysis, seenIds, matches);
  };

  for (let start = 0; start < eligible.length; start += BATCH_SIZE) {
    if (state.callsToday >= dailyCallLimit) break;

    const batch = eligible.slice(start, start + BATCH_SIZE);
    console.log(
      `Analizando lote ${Math.floor(start / BATCH_SIZE) + 1} (${batch.length} ofertas)...`,
    );

    let blocked = false;
    try {
      const batchResults = await withRetry(() => analyzeJobsBatch(batch));
      state.callsToday += 1;

      for (const job of batch) {
        let analysis = batchResults.get(job.id);
        if (!analysis) {
          if (state.callsToday >= dailyCallLimit) break;
          analysis = await withRetry(() => analyzeJob(job));
          state.callsToday += 1;
        }
        commitAnalysis(job, analysis);
      }
    } catch (err) {
      if (applyApiBlock(state, err)) {
        blocked = true;
      } else if (batch.length > 1) {
        console.warn("Fallo de parseo en lote; reintentando individualmente.");
        for (const job of batch) {
          if (state.callsToday >= dailyCallLimit) break;
          try {
            const analysis = await withRetry(() => analyzeJob(job));
            state.callsToday += 1;
            commitAnalysis(job, analysis);
          } catch (itemErr) {
            if (applyApiBlock(state, itemErr)) {
              blocked = true;
              break;
            }
            console.error(`Error analizando ${job.id}:`, itemErr);
          }
        }
      } else {
        console.error(`Error analizando ${batch[0].id}:`, err);
      }
    }

    if (blocked) break;

    if (start + BATCH_SIZE < eligible.length) {
      await sleep(DELAY_MS);
    }
  }

  return { matches, analyzed };
}

import { SKIP_CHECK_URLS } from "./availability.js";
import { normalizeJobUrl } from "./lib/url.js";
import {
  appendMatches,
  loadMatches,
  loadSeenIds,
  saveSeenIds,
} from "./repositories/jobs-repo.js";
import {
  DAILY_CALL_LIMIT,
  getSearchAvailability as readSearchAvailability,
  loadRunState,
  saveRunState,
} from "./repositories/run-state-repo.js";
import { enrichAndFilterCandidates } from "./services/enrichment.js";
import { analyzeEligibleJobs, BATCH_SIZE } from "./services/gemini-runner.js";
import { JOB_SOURCES } from "./sources/index.js";
import type {
  CollectedSourceResult,
  RawJob,
  SearchAvailability,
  SearchMatchSummary,
  SearchResult,
} from "./types.js";

const MAX_JOBS_PER_RUN = 25;

let isRunning = false;

export function getSearchAvailability(): Promise<SearchAvailability> {
  return readSearchAvailability(isRunning);
}

function interleaveBuckets(buckets: Array<{ name: string; jobs: RawJob[] }>): RawJob[] {
  const result: RawJob[] = [];
  const maxLen = buckets.reduce((max, b) => Math.max(max, b.jobs.length), 0);

  for (let i = 0; i < maxLen; i++) {
    for (const bucket of buckets) {
      if (i < bucket.jobs.length) result.push(bucket.jobs[i]);
    }
  }

  return result;
}

function formatCountMap(counts: Array<{ name: string; count: number }>): string {
  return counts
    .filter((entry) => entry.count > 0)
    .map((entry) => `${entry.name}: ${entry.count}`)
    .join(" | ");
}

async function collectAllCandidates(
  seenIds: Set<string>,
  existingUrls: Set<string>,
): Promise<{
  priorityCandidates: RawJob[];
  portalCandidates: RawJob[];
  seenUrls: Set<string>;
  alwaysEnrichIds: Set<string>;
  skipOpenCheckIds: Set<string>;
  dedupedIds: Set<string>;
  finalizers: Array<(handledJobIds: Set<string>) => Promise<void>>;
  jobSourceById: Map<string, string>;
  sourceSummary: string;
}> {
  const settled = await Promise.allSettled(
    JOB_SOURCES.map((source) => source.fetch(seenIds)),
  );

  const seenCandidateIds = new Set<string>();
  const seenUrls = new Set<string>(existingUrls);
  const priorityBuckets: Array<{ name: string; jobs: RawJob[] }> = [];
  const portalBuckets: Array<{ name: string; jobs: RawJob[] }> = [];
  const alwaysEnrichIds = new Set<string>();
  const skipOpenCheckIds = new Set<string>();
  const dedupedIds = new Set<string>();
  const finalizers: Array<(handledJobIds: Set<string>) => Promise<void>> = [];
  const jobSourceById = new Map<string, string>();

  for (const [index, result] of settled.entries()) {
    const source = JOB_SOURCES[index];
    const targetBuckets = source.priorityAll ? priorityBuckets : portalBuckets;

    if (result.status === "rejected") {
      console.error(`Error en ${source.name}:`, result.reason);
      targetBuckets.push({ name: source.name, jobs: [] });
      continue;
    }

    const payload: CollectedSourceResult = Array.isArray(result.value)
      ? { jobs: result.value }
      : result.value;

    if (payload.finalize) finalizers.push(payload.finalize);

    const uniqueForSource: RawJob[] = [];
    for (const job of payload.jobs) {
      const cleanUrl = normalizeJobUrl(job.url);
      if (!cleanUrl) continue;

      const isDuplicate =
        seenIds.has(job.id) ||
        seenCandidateIds.has(job.id) ||
        (!SKIP_CHECK_URLS.has(cleanUrl) && seenUrls.has(cleanUrl));

      if (isDuplicate) {
        if (payload.finalize) dedupedIds.add(job.id);
        continue;
      }

      if (!SKIP_CHECK_URLS.has(cleanUrl)) seenUrls.add(cleanUrl);
      seenCandidateIds.add(job.id);
      if (source.preferWebEnrichment) alwaysEnrichIds.add(job.id);
      if (source.skipOpenCheck) skipOpenCheckIds.add(job.id);
      jobSourceById.set(job.id, source.name);
      uniqueForSource.push({ ...job, url: cleanUrl });
    }

    targetBuckets.push({ name: source.name, jobs: uniqueForSource });
  }

  const allBuckets = [...priorityBuckets, ...portalBuckets];
  console.log(
    `Ofertas nuevas por fuente -> ${allBuckets.map((b) => `${b.name}: ${b.jobs.length}`).join(" | ")}`,
  );

  const sourceSummary = formatCountMap(
    allBuckets.map((b) => ({ name: b.name, count: b.jobs.length })),
  );

  return {
    priorityCandidates: interleaveBuckets(priorityBuckets),
    portalCandidates: interleaveBuckets(portalBuckets),
    seenUrls,
    alwaysEnrichIds,
    skipOpenCheckIds,
    dedupedIds,
    finalizers,
    jobSourceById,
    sourceSummary,
  };
}

export async function runJobSearch(): Promise<SearchResult> {
  const availability = await getSearchAvailability();
  if (!availability.canSearch) {
    return {
      ok: false,
      newMatches: 0,
      analyzed: 0,
      totalCandidates: 0,
      matches: [],
      availability,
    };
  }

  isRunning = true;
  const state = await loadRunState();
  const seenIds = await loadSeenIds();
  const existingMatches = await loadMatches();
  const existingUrls = new Set(
    existingMatches
      .map((m) => normalizeJobUrl(m.url))
      .filter((u): u is string => Boolean(u && !SKIP_CHECK_URLS.has(u))),
  );

  let persisted = false;
  let matches: Awaited<ReturnType<typeof analyzeEligibleJobs>>["matches"] = [];
  let finalizers: Array<(handledJobIds: Set<string>) => Promise<void>> = [];
  let dedupedIds = new Set<string>();

  const persistProgress = async () => {
    const handledIds = new Set([...seenIds, ...dedupedIds]);
    await Promise.allSettled([
      saveSeenIds(seenIds),
      appendMatches(matches),
      saveRunState(state),
      ...finalizers.map((fn) => fn(handledIds)),
    ]);
  };

  try {
    const collected = await collectAllCandidates(seenIds, existingUrls);
    finalizers = collected.finalizers;
    dedupedIds = collected.dedupedIds;

    const totalCandidates =
      collected.priorityCandidates.length + collected.portalCandidates.length;
    const remainingDailyCalls = Math.max(0, DAILY_CALL_LIMIT - state.callsToday);
    const maxTotalBudget = remainingDailyCalls * BATCH_SIZE;

    // 1) Procesamos todas las ofertas de fuentes prioritarias (ej. correos de alerta)
    const eligiblePriority = await enrichAndFilterCandidates({
      candidates: collected.priorityCandidates,
      seenIds,
      seenUrls: collected.seenUrls,
      maxJobs: Math.min(collected.priorityCandidates.length, maxTotalBudget),
      alwaysEnrichIds: collected.alwaysEnrichIds,
      skipOpenCheckIds: collected.skipOpenCheckIds,
    });

    // 2) Con el cupo restante para portales, procesamos las demás fuentes
    const remainingBudget = Math.max(0, maxTotalBudget - eligiblePriority.length);
    const eligiblePortals = await enrichAndFilterCandidates({
      candidates: collected.portalCandidates,
      seenIds,
      seenUrls: collected.seenUrls,
      maxJobs: Math.min(MAX_JOBS_PER_RUN, remainingBudget),
      alwaysEnrichIds: collected.alwaysEnrichIds,
      skipOpenCheckIds: collected.skipOpenCheckIds,
    });

    const eligible = [...eligiblePriority, ...eligiblePortals];

    const analyzedBySource = new Map<string, number>();
    const analysisResult = await analyzeEligibleJobs({
      eligible,
      state,
      seenIds,
      dailyCallLimit: DAILY_CALL_LIMIT,
      onJobAnalyzed: (jobId) => {
        const src = collected.jobSourceById.get(jobId) ?? "Otra";
        analyzedBySource.set(src, (analyzedBySource.get(src) ?? 0) + 1);
      },
    });
    matches = analysisResult.matches;

    const analyzedText = formatCountMap(
      [...analyzedBySource.entries()].map(([name, count]) => ({ name, count })),
    );
    if (analyzedText) console.log(`Analizadas por fuente -> ${analyzedText}`);

    const breakdownNote = analyzedText
      ? ` · Analizadas por fuente: ${analyzedText}`
      : collected.sourceSummary
        ? ` · Nuevas por fuente: ${collected.sourceSummary}`
        : "";

    state.lastRunAt = new Date().toISOString();
    state.lastSummary = `Analizadas con IA ${analysisResult.analyzed} de ${totalCandidates} ofertas nuevas. Coincidencias: ${matches.length}${breakdownNote}.`;

    await persistProgress();
    persisted = true;
    isRunning = false;

    const summaryList: SearchMatchSummary[] = matches
      .map(({ job, analysis }) => ({
        title: job.title,
        company: job.company,
        url: job.url,
        matchScore: analysis.matchScore,
        seniority: analysis.seniority,
        modality: analysis.modality,
        englishLevel: analysis.englishLevel,
        stack: analysis.stack,
        reason: analysis.reason,
      }))
      .sort((a, b) => b.matchScore - a.matchScore);

    return {
      ok: !state.blockedUntil,
      newMatches: matches.length,
      analyzed: analysisResult.analyzed,
      totalCandidates,
      matches: summaryList,
      availability: await getSearchAvailability(),
    };
  } finally {
    if (!persisted) await persistProgress();
    isRunning = false;
  }
}

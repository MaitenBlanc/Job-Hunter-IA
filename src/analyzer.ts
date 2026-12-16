import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { RawJob } from "./types.js";
import {
  JobAnalysisSchema,
  JobBatchAnalysisSchema,
  MY_PROFILE,
  type JobAnalysis,
} from "./schema.js";

const MODEL = "gemini-3.5-flash-lite";
const MAX_PROMPT_DESCRIPTION_CHARS = 1500;
const singleJsonSchema = z.toJSONSchema(JobAnalysisSchema);
const batchJsonSchema = z.toJSONSchema(JobBatchAnalysisSchema);

const SYSTEM_INSTRUCTION = `
Evaluá ofertas IT según el perfil del candidato y devolvé únicamente el JSON solicitado.

PERFIL:
${MY_PROFILE}
`.trim();

function stripPortalBoilerplate(text: string): string {
  return text
    .replace(
      /Ya aplicaste a esta oferta Ocultaste esta oferta, pulsa Recuperar oferta para verla de nuevo en los listados Eliminado de Ofertas ocultas Deshacer Descripci[óo]n de la oferta/gi,
      "",
    )
    .replace(/Denunciar esta publicaci[óo]n/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

let client: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  if (!client) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("Falta definir GEMINI_API_KEY en el archivo .env");
    client = new GoogleGenAI({ apiKey });
  }
  return client;
}

function formatJobBlock(job: RawJob, index?: number): string {
  const prefix = index === undefined ? "" : `[${index}] `;
  const description = stripPortalBoilerplate(job.cleanDescription).slice(
    0,
    MAX_PROMPT_DESCRIPTION_CHARS,
  );
  return [
    `${prefix}Título: ${job.title}`,
    `Empresa: ${job.company}`,
    `Ubicación: ${job.location}`,
    `Descripción:\n${description}`,
  ].join("\n");
}

export async function analyzeJob(job: RawJob): Promise<JobAnalysis> {
  const response = await getClient().models.generateContent({
    model: MODEL,
    contents: `OFERTA:\n${formatJobBlock(job)}`,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.1,
      responseMimeType: "application/json",
      responseJsonSchema: singleJsonSchema,
    },
  });

  if (!response.text) {
    throw new Error("Gemini devolvió una respuesta vacía");
  }

  return JobAnalysisSchema.parse(JSON.parse(response.text));
}

export async function analyzeJobsBatch(
  jobs: RawJob[],
): Promise<Map<string, JobAnalysis>> {
  const results = new Map<string, JobAnalysis>();
  if (jobs.length === 0) return results;

  if (jobs.length === 1) {
    results.set(jobs[0].id, await analyzeJob(jobs[0]));
    return results;
  }

  const contents = [
    "Evaluá cada oferta según su índice [i] y devolvé una entrada por cada índice en `results`:",
    ...jobs.map((job, index) => formatJobBlock(job, index)),
  ].join("\n\n---\n\n");

  const response = await getClient().models.generateContent({
    model: MODEL,
    contents,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.1,
      responseMimeType: "application/json",
      responseJsonSchema: batchJsonSchema,
    },
  });

  if (!response.text) {
    throw new Error("Gemini devolvió una respuesta vacía");
  }

  const parsed = JobBatchAnalysisSchema.parse(JSON.parse(response.text));
  for (const item of parsed.results) {
    const target = jobs[item.index];
    if (!target || results.has(target.id)) continue;

    const { index: _index, ...analysis } = item;
    results.set(target.id, analysis);
  }

  return results;
}
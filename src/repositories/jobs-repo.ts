import path from "node:path";
import { readJsonFile, writeJsonFile } from "../lib/storage.js";
import { normalizeJobUrl } from "../lib/url.js";
import type { JobAnalysis } from "../schema.js";
import type { RawJob, SavedMatch } from "../types.js";

const SEEN_PATH = path.resolve("data/seen.json");
const MATCHES_PATH = path.resolve("data/matches.json");

export async function loadSeenIds(): Promise<Set<string>> {
  const ids = await readJsonFile<string[]>(SEEN_PATH, []);
  return new Set(ids);
}

export async function saveSeenIds(ids: Set<string>): Promise<void> {
  await writeJsonFile(SEEN_PATH, [...ids]);
}

export async function loadMatches(): Promise<SavedMatch[]> {
  return readJsonFile<SavedMatch[]>(MATCHES_PATH, []);
}

export async function saveMatches(matches: SavedMatch[]): Promise<void> {
  await writeJsonFile(MATCHES_PATH, matches);
}

export async function appendMatches(
  newMatches: Array<{ job: RawJob; analysis: JobAnalysis }>,
): Promise<SavedMatch[]> {
  const existing = await loadMatches();
  const seenIds = new Set(existing.map((item) => item.id));
  const now = new Date().toISOString();
  const formatted: SavedMatch[] = [];

  for (const { job, analysis } of newMatches) {
    if (seenIds.has(job.id)) continue;

    const cleanUrl = normalizeJobUrl(job.url);
    if (!cleanUrl) continue;

    seenIds.add(job.id);
    formatted.push({
      id: job.id,
      title: job.title,
      company: job.company,
      url: cleanUrl,
      location: job.location,
      foundAt: now,
      status: "pending",
      matchScore: analysis.matchScore,
      seniority: analysis.seniority,
      modality: analysis.modality,
      englishLevel: analysis.englishLevel,
      stack: analysis.stack,
      missingSkills: analysis.missingSkills,
      reason: analysis.reason,
    });
  }

  const merged = [...formatted, ...existing].sort(
    (a, b) => b.matchScore - a.matchScore,
  );

  await saveMatches(merged);
  return merged;
}

export async function updateMatchStatus(
  id: string,
  status: SavedMatch["status"],
): Promise<SavedMatch | null> {
  const matches = await loadMatches();
  const target = matches.find((item) => item.id === id);
  if (!target) return null;

  target.status = status;
  await saveMatches(matches);
  return target;
}

import type { JobAnalysis } from "./schema.js";

export interface RawJob {
  id: string;
  title: string;
  company: string;
  url: string;
  location: string;
  cleanDescription: string;
}

export interface SavedMatch {
  id: string;
  title: string;
  company: string;
  url: string;
  location: string;
  foundAt: string;
  status: "pending" | "applied" | "discarded";
  matchScore: number;
  seniority: JobAnalysis["seniority"];
  modality: JobAnalysis["modality"];
  englishLevel: JobAnalysis["englishLevel"];
  stack: string[];
  missingSkills: string[];
  reason: string;
}

export interface CleanupResult {
  checked: number;
  discarded: number;
  unverified: number;
  discardedTitles: string[];
}

export interface RunState {
  date: string;
  callsToday: number;
  blockedUntil: string | null;
  blockReason: string | null;
  lastRunAt: string | null;
  lastSummary: string | null;
}

export interface SearchAvailability {
  canSearch: boolean;
  isRunning: boolean;
  reason: string | null;
  blockedUntil: string | null;
  callsToday: number;
  dailyLimit: number;
  lastRunAt: string | null;
  lastSummary: string | null;
}

export interface SearchMatchSummary {
  title: string;
  company: string;
  url: string;
  matchScore: number;
  seniority: JobAnalysis["seniority"];
  modality: JobAnalysis["modality"];
  englishLevel: JobAnalysis["englishLevel"];
  stack: string[];
  reason: string;
}

export interface SearchResult {
  ok: boolean;
  newMatches: number;
  analyzed: number;
  totalCandidates: number;
  matches: SearchMatchSummary[];
  availability: SearchAvailability;
}

export interface CollectedSourceResult {
  jobs: RawJob[];
  finalize?: (handledJobIds: Set<string>) => Promise<void>;
}

export interface JobSource {
  readonly name: string;
  readonly preferWebEnrichment?: boolean;
  readonly skipOpenCheck?: boolean;
  readonly priorityAll?: boolean;
  fetch: (seenIds: Set<string>) => Promise<RawJob[] | CollectedSourceResult>;
}

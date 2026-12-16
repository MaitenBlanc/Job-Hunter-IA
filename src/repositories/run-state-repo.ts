import path from "node:path";
import { readJsonFile, writeJsonFile } from "../lib/storage.js";
import type { RunState, SearchAvailability } from "../types.js";

const STATE_PATH = path.resolve("data/run-state.json");
export const DAILY_CALL_LIMIT = 150;

const todayKey = () => new Date().toISOString().slice(0, 10);

export async function loadRunState(): Promise<RunState> {
  const today = todayKey();
  const raw = await readJsonFile<RunState | null>(STATE_PATH, null);
  if (!raw) {
    return {
      date: today,
      callsToday: 0,
      blockedUntil: null,
      blockReason: null,
      lastRunAt: null,
      lastSummary: null,
    };
  }

  if (raw.date !== today) {
    return {
      date: today,
      callsToday: 0,
      blockedUntil: null,
      blockReason: null,
      lastRunAt: raw.lastRunAt,
      lastSummary: raw.lastSummary,
    };
  }

  return raw;
}

export async function saveRunState(state: RunState): Promise<void> {
  await writeJsonFile(STATE_PATH, state);
}

export async function getSearchAvailability(isRunning: boolean): Promise<SearchAvailability> {
  const state = await loadRunState();
  const now = Date.now();

  if (state.blockedUntil && new Date(state.blockedUntil).getTime() <= now) {
    state.blockedUntil = null;
    state.blockReason = null;
    await saveRunState(state);
  }

  let canSearch = true;
  let reason: string | null = null;

  if (!process.env.GEMINI_API_KEY?.trim()) {
    canSearch = false;
    reason = "Falta definir GEMINI_API_KEY en el archivo .env.";
  } else if (isRunning) {
    canSearch = false;
    reason = "Hay una búsqueda en curso. Esperá a que termine.";
  } else if (state.blockedUntil) {
    canSearch = false;
    reason =
      state.blockReason ??
      "Búsqueda pausada temporalmente por límite de la API.";
  } else if (state.callsToday >= DAILY_CALL_LIMIT) {
    canSearch = false;
    reason = `Alcanzaste el tope preventivo diario (${DAILY_CALL_LIMIT} análisis con Gemini). Se reinicia mañana.`;
  }

  return {
    canSearch,
    isRunning,
    reason,
    blockedUntil: state.blockedUntil,
    callsToday: state.callsToday,
    dailyLimit: DAILY_CALL_LIMIT,
    lastRunAt: state.lastRunAt,
    lastSummary: state.lastSummary,
  };
}

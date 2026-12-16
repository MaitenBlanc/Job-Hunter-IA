import { checkJobUrlIsOpen } from "../availability.js";
import { sleep } from "../lib/http.js";
import { loadMatches, saveMatches } from "../repositories/jobs-repo.js";
import type { CleanupResult } from "../types.js";

const CLEANUP_CONCURRENCY = 4;

export async function pruneClosedPendingMatches(): Promise<CleanupResult> {
  const matches = await loadMatches();
  const pending = matches.filter((m) => m.status === "pending");

  let discarded = 0;
  let unverified = 0;
  const discardedTitles: string[] = [];

  for (let start = 0; start < pending.length; start += CLEANUP_CONCURRENCY) {
    const wave = pending.slice(start, start + CLEANUP_CONCURRENCY);
    const checks = await Promise.all(wave.map((item) => checkJobUrlIsOpen(item.url)));

    for (let i = 0; i < wave.length; i++) {
      const item = wave[i];
      const check = checks[i];

      if (!check.open) {
        item.status = "discarded";
        item.reason = `[Cerrada] ${check.reason ?? "Publicación no disponible"} — ${item.reason}`;
        discarded += 1;
        discardedTitles.push(item.title);
      } else if (!check.verified) {
        unverified += 1;
      }
    }

    if (start + CLEANUP_CONCURRENCY < pending.length) {
      await sleep(300);
    }
  }

  if (discarded > 0) {
    await saveMatches(matches);
  }

  return {
    checked: pending.length,
    discarded,
    unverified,
    discardedTitles,
  };
}

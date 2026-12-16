import { checkJobUrlIsOpen, SKIP_CHECK_URLS, type OpenCheckResult } from "../availability.js";
import { matchesLocalFilter } from "../filters/job-filter.js";
import { sleep } from "../lib/http.js";
import { normalizeJobUrl } from "../lib/url.js";
import {
  extractLinkedInJobId,
  fetchLinkedInJobDescription,
} from "../sources/linkedin-jobs.js";
import type { RawJob } from "../types.js";

const PRECHECK_CONCURRENCY = 4;
const SHORT_SNIPPET_THRESHOLD = 400;

export interface EnrichmentOptions {
  candidates: RawJob[];
  seenIds: Set<string>;
  seenUrls: Set<string>;
  maxJobs: number;
  alwaysEnrichIds: Set<string>;
  skipOpenCheckIds: Set<string>;
}

export async function enrichAndFilterCandidates({
  candidates,
  seenIds,
  seenUrls,
  maxJobs,
  alwaysEnrichIds,
  skipOpenCheckIds,
}: EnrichmentOptions): Promise<RawJob[]> {
  const eligible: RawJob[] = [];
  let cursor = 0;
  let linkedInGuestCalls = 0;

  while (cursor < candidates.length && eligible.length < maxJobs) {
    const waveSize = Math.min(PRECHECK_CONCURRENCY, maxJobs - eligible.length);
    const wave = candidates.slice(cursor, cursor + waveSize);
    const baseIndex = cursor;
    cursor += wave.length;

    const checks = await Promise.all(
      wave.map((job) =>
        skipOpenCheckIds.has(job.id) &&
        job.cleanDescription.length >= SHORT_SNIPPET_THRESHOLD
          ? Promise.resolve<OpenCheckResult>({ open: true, verified: true })
          : checkJobUrlIsOpen(job.url),
      ),
    );

    for (let i = 0; i < wave.length; i++) {
      if (eligible.length >= maxJobs) break;

      const job = wave[i];
      const check = checks[i];
      const displayIdx = baseIndex + i + 1;

      if (!check.open) {
        console.log(
          `[${displayIdx}/${candidates.length}] DESCARTADA (no disponible): ${job.title} — ${check.reason}`,
        );
        seenIds.add(job.id);
        continue;
      }

      let redirectedToBlockedDomain = false;
      if (check.resolvedUrl) {
        const resolvedCleanUrl = normalizeJobUrl(check.resolvedUrl);
        if (!resolvedCleanUrl) {
          // Redirección a dominio descartado (ej. google.com/search desde alerta de Google Jobs):
          // mantenemos la URL de alerta original y su snippet del correo.
          redirectedToBlockedDomain = true;
        } else if (
          resolvedCleanUrl !== job.url &&
          !SKIP_CHECK_URLS.has(resolvedCleanUrl)
        ) {
          if (seenUrls.has(resolvedCleanUrl)) {
            console.log(
              `[${displayIdx}/${candidates.length}] DESCARTADA (duplicada tras redirección): ${job.title}`,
            );
            seenIds.add(job.id);
            continue;
          }
          seenUrls.add(resolvedCleanUrl);
          job.url = resolvedCleanUrl;
        }
      }

      const forceWebEnrich = alwaysEnrichIds.has(job.id) && !redirectedToBlockedDomain;
      let webDescription = "";

      if (forceWebEnrich) {
        if (check.extractedText && check.extractedText.length >= 120) {
          webDescription = check.extractedText;
        }
      } else if (
        !redirectedToBlockedDomain &&
        job.cleanDescription.length < SHORT_SNIPPET_THRESHOLD &&
        check.extractedText &&
        check.extractedText.length > job.cleanDescription.length
      ) {
        webDescription = check.extractedText;
      }

      // Para enlaces de LinkedIn que cayeron en authwall/999 al abrir la URL, usamos el endpoint público jobs-guest
      if (
        !webDescription &&
        job.url.includes("linkedin.com/jobs/view/") &&
        (forceWebEnrich || job.cleanDescription.length < SHORT_SNIPPET_THRESHOLD)
      ) {
        const linkedInJobId = extractLinkedInJobId(job.url);
        if (linkedInJobId) {
          if (linkedInGuestCalls > 0) await sleep(1500);
          linkedInGuestCalls += 1;
          const guestText = await fetchLinkedInJobDescription(linkedInJobId);
          if (guestText.length >= 120) {
            webDescription = guestText;
          }
        }
      }

      if (webDescription) {
        job.cleanDescription = webDescription;
        if (!matchesLocalFilter(job.title, job.location, job.cleanDescription)) {
          console.log(
            `[${displayIdx}/${candidates.length}] DESCARTADA (filtro local tras leer página): ${job.title}`,
          );
          seenIds.add(job.id);
          continue;
        }
      }

      eligible.push(job);
    }
  }

  return eligible;
}

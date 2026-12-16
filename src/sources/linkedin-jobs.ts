import * as cheerio from "cheerio";
import {
  cleanTextSnippet,
  hasDisqualifyingSignal,
  matchesLocalFilter,
} from "../filters/job-filter.js";
import { BROWSER_HEADERS, sleep } from "../lib/http.js";
import { normalizeJobUrl } from "../lib/url.js";
import type { RawJob } from "../types.js";
import { fetchLinkedInJobsViaSerper } from "./linkedin-posts.js";

const randomDelay = () => sleep(900 + Math.floor(Math.random() * 700));

interface SearchParams {
  keywords: string;
  location: string;
  onlyLastWeek?: boolean;
  remoteOnly?: boolean;
  limit?: number;
}

export function extractLinkedInJobId(url: string, urn?: string): string | null {
  if (urn) {
    const parts = urn.split(":");
    const last = parts.at(-1);
    if (last && /^\d+$/.test(last)) return last;
  }
  const match =
    url.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d+)/i) ?? url.match(/(\d+)(?:\?|$)/);
  return match ? match[1] : null;
}

export async function fetchLinkedInJobDescription(jobId: string): Promise<string> {
  try {
    const res = await fetch(
      `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`,
      { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(8_000) },
    );

    if (!res.ok) return "";

    const html = await res.text();
    const $ = cheerio.load(html);
    const container = $(".show-more-less-html__markup, .description__text").first();
    const rawText = container.length ? container.text() : $.text();
    return cleanTextSnippet(rawText);
  } catch {
    return "";
  }
}

export async function fetchLinkedInJobs(
  seenIds: Set<string>,
  params: SearchParams
): Promise<RawJob[]> {
  const query = new URLSearchParams({
    keywords: params.keywords,
    location: params.location,
    f_E: "1,2,3", // 1 = Pasantía, 2 = Junior, 3 = Associate / Semi-Senior
    start: "0",
  });

  if (params.onlyLastWeek) query.set("f_TPR", "r604800"); // Últimos 7 días
  if (params.remoteOnly) query.set("f_WT", "2"); // 2 = Remoto

  const searchUrl = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${query}`;
  const res = await fetch(searchUrl, { headers: BROWSER_HEADERS, signal: AbortSignal.timeout(8_000) });

  if (res.status === 429 || res.status === 999) {
    console.warn(`LinkedIn limitó temporalmente la IP (${res.status}). Probá de nuevo más tarde.`);
    return [];
  }
  if (!res.ok) {
    throw new Error(`Error consultando LinkedIn Jobs: ${res.status}`);
  }

  const html = await res.text();
  const $ = cheerio.load(html);
  const cards = $("li").toArray().slice(0, params.limit ?? 10);
  const results: RawJob[] = [];

  for (const el of cards) {
    const card = $(el);
    const title = card.find("h3.base-search-card__title").text().trim();
    const company = card.find("h4.base-search-card__subtitle").text().trim();
    const location = card.find("span.job-search-card__location").text().trim();
    const rawUrl = card.find("a.base-card__full-link").attr("href")?.split("?")[0] ?? "";
    const urn = card.find("[data-entity-urn]").attr("data-entity-urn");

    const jobId = extractLinkedInJobId(rawUrl, urn);
    if (!jobId || !title) continue;

    const id = `linkedin-job-${jobId}`;
    if (seenIds.has(id)) continue;

    const resolvedLocation = location || params.location;
    if (hasDisqualifyingSignal(title, resolvedLocation, "")) continue;

    await randomDelay();
    const cleanDescription = await fetchLinkedInJobDescription(jobId);
    if (!cleanDescription) continue;
    if (!matchesLocalFilter(title, resolvedLocation, cleanDescription)) continue;

    results.push({
      id,
      title,
      company: company || "Empresa en LinkedIn",
      url: normalizeJobUrl(rawUrl) ?? `https://www.linkedin.com/jobs/view/${jobId}`,
      location: resolvedLocation,
      cleanDescription,
    });
  }

  return results;
}

export async function fetchLinkedInCandidates(seenIds: Set<string>): Promise<RawJob[]> {
  const rawLinkedIn = await fetchLinkedInJobs(seenIds, {
    keywords:
      '(Junior OR Trainee OR "Semi Senior" OR "Semi-Senior" OR SSR) AND (Angular OR React OR "Next.js" OR Java OR TypeScript)',
    location: "Argentina",
    onlyLastWeek: true,
    limit: 8,
  });
  return rawLinkedIn.length > 0
    ? rawLinkedIn
    : await fetchLinkedInJobsViaSerper(seenIds);
}
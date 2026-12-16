import { hasDisqualifyingSignal, matchesLocalFilter } from "../filters/job-filter.js";
import { hashJobUrl, normalizeJobUrl } from "../lib/url.js";
import type { RawJob } from "../types.js";
import { searchSerper } from "./serper.js";

export async function fetchLinkedInPosts(seenIds: Set<string>): Promise<RawJob[]> {
  const query =
    'site:linkedin.com/posts ("buscamos" OR "búsqueda" OR "sumamos") (junior OR trainee OR ssr OR "semi senior" OR "semi-senior") (angular OR react OR java OR typescript OR "full stack") argentina';

  const items = await searchSerper(query);
  const results: RawJob[] = [];
  const seenUrls = new Set<string>();

  for (const item of items) {
    const cleanUrl = normalizeJobUrl(item.link);
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);

    const id = `linkedin-post-${hashJobUrl(cleanUrl)}`;
    if (seenIds.has(id)) continue;

    const title = item.title.replace(/\s*\|\s*LinkedIn.*$/i, "").trim();
    const location = "Argentina / Remoto (ver post)";
    const cleanDescription = [item.title, item.date, item.snippet].filter(Boolean).join(" — ");

    if (hasDisqualifyingSignal(title, location, cleanDescription)) continue;

    results.push({
      id,
      title,
      company: "Publicación de LinkedIn",
      url: cleanUrl,
      location,
      cleanDescription,
    });
  }

  return results;
}

export async function fetchLinkedInJobsViaSerper(seenIds: Set<string>): Promise<RawJob[]> {
  const query =
    'site:ar.linkedin.com/jobs/view (junior OR trainee OR ssr OR "semi senior" OR "semi-senior") (angular OR react OR "next.js" OR java OR typescript OR "full stack")';

  const items = await searchSerper(query);
  const results: RawJob[] = [];
  const seenUrls = new Set<string>();

  for (const item of items) {
    const cleanUrl = normalizeJobUrl(item.link);
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);

    const jobIdMatch = cleanUrl.match(/-(\d+)(?:\/|$)/) ?? cleanUrl.match(/\/view\/(\d+)/);
    const id = jobIdMatch
      ? `linkedin-job-${jobIdMatch[1]}`
      : `linkedin-job-${hashJobUrl(cleanUrl)}`;

    if (seenIds.has(id)) continue;

    const title = item.title.replace(/\s*\|\s*LinkedIn.*$/i, "").trim();
    const cleanDescription = [item.title, item.date, item.snippet].filter(Boolean).join(" — ");

    if (!matchesLocalFilter(title, "Argentina", cleanDescription)) continue;

    results.push({
      id,
      title,
      company: "LinkedIn Empleos",
      url: cleanUrl,
      location: "Argentina",
      cleanDescription,
    });
  }

  return results;
}
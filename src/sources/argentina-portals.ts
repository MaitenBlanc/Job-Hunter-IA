import { matchesLocalFilter } from "../filters/job-filter.js";
import { hashJobUrl, normalizeJobUrl } from "../lib/url.js";
import type { RawJob } from "../types.js";
import { searchSerper } from "./serper.js";

const AR_QUERIES = [
  {
    source: "bumeran-zonajobs",
    q: '(site:bumeran.com.ar/empleos OR site:zonajobs.com.ar/empleos) (junior OR trainee OR ssr OR "semi senior" OR "semi-senior" OR "sin experiencia") (angular OR react OR java OR typescript OR "full stack" OR desarrollador)',
  },
  {
    source: "computrabajo-empleosit",
    q: '(site:ar.computrabajo.com/ofertas-de-trabajo OR site:empleosit.com.ar) (junior OR trainee OR ssr OR "semi senior" OR "semi-senior") (angular OR react OR java OR typescript OR "full stack" OR desarrollador)',
  },
  {
    source: "indeed",
    q: 'site:ar.indeed.com/viewjob (junior OR trainee OR ssr OR "semi senior" OR "semi-senior") (angular OR react OR "next.js" OR java OR typescript OR node OR python OR "full stack" OR desarrollador)',
  },
];

function detectPortalName(url: string): string {
  if (url.includes("bumeran.com.ar")) return "Bumeran";
  if (url.includes("zonajobs.com.ar")) return "ZonaJobs";
  if (url.includes("computrabajo.com")) return "Computrabajo";
  if (url.includes("empleosit.com.ar")) return "EmpleosIT";
  if (url.includes("indeed.com")) return "Indeed";
  return "Portal AR";
}

export async function fetchArgentinaPortals(seenIds: Set<string>): Promise<RawJob[]> {
  const results: RawJob[] = [];
  const seenUrls = new Set<string>();

  const settled = await Promise.allSettled(
    AR_QUERIES.map(async ({ source, q }) => ({
      source,
      items: await searchSerper(q),
    })),
  );

  for (const entry of settled) {
    if (entry.status === "rejected") {
      console.error("Error en query de Portales AR:", entry.reason);
      continue;
    }

    const { source, items } = entry.value;
    for (const item of items) {
      const cleanUrl = normalizeJobUrl(item.link);
      if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
      if (source === "indeed" && !cleanUrl.includes("jk=")) continue;
      seenUrls.add(cleanUrl);

      const id = `ar-${source}-${hashJobUrl(cleanUrl)}`;
      if (seenIds.has(id)) continue;

      const cleanDescription = [item.title, item.date, item.snippet]
        .filter(Boolean)
        .join(" — ");

      if (!matchesLocalFilter(item.title, "Argentina", cleanDescription)) continue;

      results.push({
        id,
        title: item.title.replace(/\s*[-|]\s*(Bumeran|ZonaJobs|Computrabajo|EmpleosIT|Indeed).*$/i, "").trim(),
        company: detectPortalName(cleanUrl),
        url: cleanUrl,
        location: "Argentina",
        cleanDescription,
      });
    }
  }

  return results;
}
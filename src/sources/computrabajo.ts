import * as cheerio from "cheerio";
import { cleanTextSnippet, hasDisqualifyingSignal } from "../filters/job-filter.js";
import { BROWSER_HEADERS } from "../lib/http.js";
import { hashJobUrl, normalizeJobUrl } from "../lib/url.js";
import type { RawJob } from "../types.js";

const COMPUTRABAJO_URLS = [
  "https://ar.computrabajo.com/trabajo-de-desarrollador?pubdate=7",
  "https://ar.computrabajo.com/trabajo-de-desarrollador?pubdate=7&p=2",
];

const IT_CARD_PATTERN =
  /(?<![a-z0-9_])(developer|desarrollador|desarrolladora|software|programador|programadora|fullstack|full[\s-]?stack|frontend|front[\s-]?end|backend|back[\s-]?end|qa|tester|devops|sre|react|angular|next\.?js|typescript|javascript|java|spring|node\.?js|nestjs|python|php|c#|\.net|sql|postgres|mongodb|cypress|drupal|moodle|payload|sistemas|web)(?![a-z0-9_])/i;

const NON_SOFTWARE_PATTERN =
  /\b(cnc|dom[óo]tica|instalador|tornero|fresador|plc|electromec[áa]nic[oa]|electricista|operario|mantenimiento|jefe de obra|inmobiliaria|propiedad horizontal|comercial|negocios|ventas|vendedor)\b/i;

async function fetchListingPage(pageUrl: string, allowMissing: boolean): Promise<string> {
  const res = await fetch(pageUrl, {
    headers: BROWSER_HEADERS,
    signal: AbortSignal.timeout(10_000),
  });

  if (res.status === 403 || res.status === 429) {
    console.warn(`Computrabajo limitó el acceso (${res.status}).`);
    return "";
  }
  if (!res.ok) {
    if (allowMissing) return "";
    throw new Error(`Error consultando Computrabajo (${res.status})`);
  }

  return res.text();
}

export async function fetchComputrabajoJobs(seenIds: Set<string>): Promise<RawJob[]> {
  const pages = await Promise.allSettled(
    COMPUTRABAJO_URLS.map((url, idx) => fetchListingPage(url, idx > 0)),
  );

  const results: RawJob[] = [];
  const seenUrls = new Set<string>();

  for (const page of pages) {
    if (page.status === "rejected") {
      console.error("Error en página de Computrabajo:", page.reason);
      continue;
    }
    if (!page.value) continue;

    const $ = cheerio.load(page.value);
    for (const el of $("article.box_offer").toArray()) {
      const card = $(el);
      const linkEl = card.find("a.js-o-link").first();
      const title = linkEl.text().trim();
      const href = linkEl.attr("href")?.trim();
      if (!title || !href) continue;

      let cleanUrl: string | null = null;
      try {
        cleanUrl = normalizeJobUrl(new URL(href, "https://ar.computrabajo.com").toString());
      } catch {
        continue;
      }
      if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
      seenUrls.add(cleanUrl);

      const id = `computrabajo-${hashJobUrl(cleanUrl)}`;
      if (seenIds.has(id)) continue;

      const company =
        card.find("a[offer-grid-offer-company-link], p.fs16 a").first().text().trim() ||
        "Empresa en Computrabajo";
      const location =
        card.find("p.fs16").eq(1).text().replace(/\s+/g, " ").trim() || "Argentina";
      const cardSummary = cleanTextSnippet(card.text(), 350);

      if (!IT_CARD_PATTERN.test(`${title} ${cleanUrl}`)) continue;
      if (NON_SOFTWARE_PATTERN.test(`${title} ${cardSummary}`)) continue;
      if (hasDisqualifyingSignal(title, location, cardSummary)) continue;

      results.push({
        id,
        title,
        company,
        url: cleanUrl,
        location,
        cleanDescription: cardSummary,
      });
    }
  }

  return results;
}

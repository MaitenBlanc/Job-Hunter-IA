import { htmlToCleanText, matchesLocalFilter } from "../filters/job-filter.js";
import type { RawJob } from "../types.js";

interface GetOnBrdJob {
  id: string;
  attributes: {
    title: string;
    description?: string;
    functions?: string;
    desirable?: string;
    remote?: boolean;
    remote_zone?: string | null;
    countries?: string[];
    company?: {
      data?: {
        attributes?: {
          name?: string;
        };
      };
    };
  };
  links?: {
    public_url?: string;
  };
}

interface GetOnBrdResponse {
  data?: GetOnBrdJob[];
}

export async function fetchGetOnBrdJobs(seenIds: Set<string>): Promise<RawJob[]> {
  const url =
    "https://www.getonbrd.com/api/v0/categories/programming/jobs?per_page=30&page=1&expand[]=company";

  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Error consultando Get on Board (${res.status})`);
  }

  const json = (await res.json()) as GetOnBrdResponse;
  const results: RawJob[] = [];

  for (const item of json.data ?? []) {
    const id = `getonbrd-${item.id}`;
    if (seenIds.has(id)) continue;

    const attrs = item.attributes;
    const countries = attrs.countries ?? [];

    // Si limita por país y NO es remoto ni incluye Argentina, la salteamos
    const acceptsArgentina =
      attrs.remote ||
      countries.length === 0 ||
      countries.some((c) => c.toLowerCase().includes("argentina"));

    if (!acceptsArgentina) continue;

    const rawHtml = [attrs.description, attrs.functions, attrs.desirable]
      .filter(Boolean)
      .join(" ");
    const cleanDescription = htmlToCleanText(rawHtml);

    const location = attrs.remote
      ? `Remoto (${attrs.remote_zone || "LATAM"})`
      : countries.join(", ") || "LATAM";

    if (!matchesLocalFilter(attrs.title, location, cleanDescription)) continue;

    results.push({
      id,
      title: attrs.title,
      company: attrs.company?.data?.attributes?.name || "Empresa en Get on Board",
      url: item.links?.public_url || `https://www.getonbrd.com/jobs/${item.id}`,
      location,
      cleanDescription,
    });
  }

  return results;
}
import { cleanTextSnippet, matchesLocalFilter } from "../filters/job-filter.js";
import { normalizeJobUrl } from "../lib/url.js";
import type { RawJob } from "../types.js";

interface WhatIdoRow {
  id: string | number;
  created_at?: string;
  titulo?: string | null;
  link?: string | null;
  empresa?: string | null;
  keywords?: string[] | string | null;
  descripcion?: string | null;
  tipo?: string | null;
  seniority?: string | null;
  modalidad?: string | null;
  salario?: string | null;
  pais?: string | null;
  idiomas_requeridos?: string[] | string | null;
}

function formatList(value?: string[] | string | null): string {
  if (!value) return "";
  return Array.isArray(value) ? value.join(", ") : String(value);
}

export async function fetchWhatIdoJobs(seenIds: Set<string>): Promise<RawJob[]> {
  const apiUrl = process.env.WHATIDO_API_URL?.trim();
  const anonKey = process.env.WHATIDO_ANON_KEY?.trim();

  if (!apiUrl || !anonKey) {
    console.info("whatIDO: omitido (falta WHATIDO_API_URL o WHATIDO_ANON_KEY en .env).");
    return [];
  }

  const res = await fetch(apiUrl, {
    headers: {
      Accept: "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (res.status === 401 || res.status === 403) {
    console.warn(
      `whatIDO devolvió ${res.status}: la tabla requiere sesión iniciada (RLS), no permite lectura solo con apikey pública.`,
    );
    return [];
  }

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Error consultando whatIDO (${res.status}): ${body}`);
  }

  const rows = (await res.json()) as WhatIdoRow[];

  if (rows.length === 0) {
    console.info(
      "whatIDO devolvió 0 filas (posible política RLS que exige usuario autenticado).",
    );
    return [];
  }

  const results: RawJob[] = [];

  for (const row of rows) {
    const title = row.titulo?.trim();
    if (!title) continue;

    const id = `whatido-${row.id}`;
    if (seenIds.has(id)) continue;

    // Descarte rápido si el campo seniority ya indica Senior/Lead
    const seniorityLower = (row.seniority ?? "").toLowerCase();
    if (
      seniorityLower.includes("senior") &&
      !seniorityLower.includes("semi") &&
      !seniorityLower.includes("junior")
    ) {
      continue;
    }

    const keywords = formatList(row.keywords);
    const idiomas = formatList(row.idiomas_requeridos);
    const location = [row.modalidad, row.pais].filter(Boolean).join(" - ") || "Argentina / Remoto";

    const cleanDescription = cleanTextSnippet(
      [
        title,
        row.seniority ? `Seniority: ${row.seniority}` : "",
        row.modalidad ? `Modalidad: ${row.modalidad}` : "",
        row.pais ? `País: ${row.pais}` : "",
        row.salario ? `Salario: ${row.salario}` : "",
        idiomas ? `Idiomas: ${idiomas}` : "",
        keywords ? `Keywords: ${keywords}` : "",
        row.descripcion ?? "",
      ]
        .filter(Boolean)
        .join(" | "),
    );

    if (!matchesLocalFilter(title, location, cleanDescription)) continue;

    const rawLink = row.link?.trim() ?? "";
    const url = (rawLink && normalizeJobUrl(rawLink)) || "https://whatido.tech/ofertas.html";

    results.push({
      id,
      title,
      company: row.empresa?.trim() || "Comunidad whatIDO",
      url,
      location,
      cleanDescription,
    });
  }

  return results;
}
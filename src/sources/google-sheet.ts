import { hasDisqualifyingSignal } from "../filters/job-filter.js";
import { hashJobUrl, normalizeJobUrl } from "../lib/url.js";
import type { RawJob } from "../types.js";

const DEFAULT_SHEET_CSV_URL =
  "https://docs.google.com/spreadsheets/d/1o8VMXLyq_3Q10Kidf7HiYGRY4d0Pn7gV/export?format=csv&gid=847587127";
const MAX_SHEET_CANDIDATES = 15;

const POSITIVE_LOCATION_TOKENS = [
  "argentina",
  "latam",
  "latin america",
  "latinoamérica",
  "latinoamerica",
  "global",
  "worldwide",
  "anywhere",
  "caba",
  "buenos aires",
  "córdoba",
  "cordoba",
  "rosario",
  "mendoza",
  "tucumán",
  "tucuman",
  "la plata",
];

const GENERIC_REMOTE_PATTERN =
  /^(?:100%\s*|fully\s+)?(?:remote|remoto|teletrabajo|home office)(?:\s*(?:only|worldwide|global|latam|argentina))?$/i;

const IT_POSITION_PATTERN =
  /(?<![a-z0-9_])(developer|desarrollador|desarrolladora|software|engineer|ingeniero|ingeniera|fullstack|full[\s-]?stack|frontend|front[\s-]?end|backend|back[\s-]?end|qa|tester|testes|programador|programadora|devops|sre|web|react|angular|next\.?js|typescript|javascript|java|spring|node\.?js|nestjs|python|php|c#|\.net|sql|postgres|mongodb|cypress|drupal|moodle|payload|intern|trainee|junior|jr|ssr|semi[\s-]?senior)(?![a-z0-9_])/i;

const SENIOR_ROW_PATTERN =
  /\b(senior|sr\.?|lead|staff|principal|architect|director|manager|head of|vp)\b/i;
const ENTRY_TO_MID_ROW_PATTERN =
  /\b(junior|jr\.?|trainee|intern|pasant[ií]a|ssr|semi[\s-]?senior)\b/i;

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];

    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && csvText[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }

  return rows;
}

export function parseBracedList(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return [trimmed];
  }

  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];

  const [parsed] = parseCsvRows(inner);
  return (parsed ?? []).map((v) => v.trim()).filter(Boolean);
}

export function isAcceptableSheetLocation(locations: string[]): boolean {
  if (locations.length === 0) return true;

  if (
    locations.some((loc) =>
      POSITIVE_LOCATION_TOKENS.some((token) => loc.toLowerCase().includes(token)),
    )
  ) {
    return true;
  }

  return locations.every((loc) => GENERIC_REMOTE_PATTERN.test(loc.trim()));
}

export function filterSheetPositions(positions: string[]): string[] {
  const hasSeniorPosition = positions.some((p) => SENIOR_ROW_PATTERN.test(p));
  const hasEntryOrMidPosition = positions.some((p) => ENTRY_TO_MID_ROW_PATTERN.test(p));

  // Si la fila mezcla roles Senior/Lead y ninguno explícito Trainee/Jr/SSR, probablemente busca Senior
  if (hasSeniorPosition && !hasEntryOrMidPosition) {
    return [];
  }

  return positions.filter(
    (pos) => !hasDisqualifyingSignal(pos, "", "") && IT_POSITION_PATTERN.test(pos),
  );
}

export async function fetchGoogleSheetJobs(seenIds: Set<string>): Promise<RawJob[]> {
  const csvUrl = process.env.GOOGLE_SHEET_CSV_URL?.trim() || DEFAULT_SHEET_CSV_URL;
  const res = await fetch(csvUrl, {
    headers: { Accept: "text/csv,text/plain;q=0.9" },
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Error consultando Google Sheet (${res.status})`);
  }

  const rows = parseCsvRows(await res.text());
  const headerIdx = rows.findIndex(
    (r) =>
      r.some((c) => c.toLowerCase() === "posiciones") &&
      r.some((c) => c.toLowerCase() === "url"),
  );
  if (headerIdx === -1) return [];

  const header = rows[headerIdx].map((c) => c.toLowerCase());
  const posIdx = header.indexOf("posiciones");
  const locIdx = header.indexOf("location");
  const urlIdx = header.indexOf("url");

  const results: RawJob[] = [];
  const seenUrls = new Set<string>();

  for (const row of rows.slice(headerIdx + 1)) {
    if (results.length >= MAX_SHEET_CANDIDATES) break;

    const rawUrl = row[urlIdx] ?? "";
    const cleanUrl = normalizeJobUrl(rawUrl);
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);

    const id = `sheet-${hashJobUrl(cleanUrl)}`;
    if (seenIds.has(id)) continue;

    const positions = parseBracedList(row[posIdx] ?? "");
    const matchingPositions = filterSheetPositions(positions);
    if (matchingPositions.length === 0) continue;

    const locations = locIdx >= 0 ? parseBracedList(row[locIdx] ?? "") : [];
    if (!isAcceptableSheetLocation(locations)) continue;

    const title = matchingPositions.slice(0, 3).join(" / ");
    const location = locations.length > 0 ? locations.join(", ") : "Remoto / A confirmar";

    results.push({
      id,
      title,
      company: "Google Sheet IT",
      url: cleanUrl,
      location,
      cleanDescription: `Posiciones: ${matchingPositions.join(", ")} | Ubicación: ${location}`,
    });
  }

  return results;
}

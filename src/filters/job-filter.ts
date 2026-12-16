import * as cheerio from "cheerio";

export const MAX_REQUIRED_YEARS = 4;

const CLOSED_PHRASES = [
  // LinkedIn y ATS en español/inglés
  "ya no se aceptan solicitudes",
  "no se aceptan más solicitudes",
  "no longer accepting applications",
  "applications are closed",
  "this job is closed",
  "job has expired",
  "posting has been closed",
  "position has been filled",
  "position filled",
  "no longer available",
  // Portales de Argentina
  "aviso finalizado",
  "el aviso ha finalizado",
  "oferta finalizada",
  "oferta expirada",
  "la oferta ha caducado",
  "esta oferta ya no está disponible",
  "este aviso ya no está disponible",
  "esta posición ya no está disponible",
  "publicación pausada",
  "búsqueda pausada",
  "busqueda pausada",
  "búsqueda cerrada",
  "busqueda cerrada",
  "vacante cerrada",
  "vacante cubierta",
  "puesto cubierto",
  // Formularios cerrados
  "ya no se aceptan respuestas",
  "no longer accepting responses",
  "this form is closed",
  "formulario cerrado",
];

const EXCLUDED_TITLE_WORDS = [
  "sr.",
  "sr ",
  "staff",
  "principal",
  "lead",
  "architect",
  "director",
  "manager",
  "head of",
  "vp ",
  "embedded c",
];

const EXCLUDED_TITLE_BOUNDARY_RE =
  /(?:(?<!semi\s)(?<!semi-)\bsenior\b|\b(?:sr\.?|vp|ios|abap|cobol)\b)/i;

const PORTUGUESE_BRAZIL_SIGNALS = [
  "experiência",
  "desejável",
  "desejavel",
  "conhecimentos em",
  "remoto brasil",
  "100% remoto brasil",
  "contratação clt",
  "regime clt",
  "vaga para",
];

const EXCLUDED_LOCATIONS = [
  "usa only",
  "us only",
  "united states only",
  "uk only",
  "eu only",
  "europe only",
  "canada only",
];

const CANDIDATE_SEEKING_PHRASES = [
  "estoy en búsqueda",
  "estoy en busqueda",
  "en búsqueda activa",
  "en busqueda activa",
  "busco mi primer empleo",
  "busco mi primer trabajo",
  "busco mi primera oportunidad",
  "buscando mi primer empleo",
  "buscando mi primera oportunidad",
  "open to work",
  "#opentowork",
];

const CORE_KEYWORDS = [
  "typescript",
  "javascript",
  "angular",
  "react",
  "next.js",
  "nextjs",
  "java",
  "spring",
  "node",
  "nestjs",
  "python",
  "php",
  "c#",
  ".net",
  "postgres",
  "postgresql",
  "sql",
  "mongodb",
  "cypress",
  "drupal",
  "moodle",
  "payload",
  "full stack",
  "fullstack",
  "frontend",
  "front-end",
  "backend",
];

export function cleanTextSnippet(text: string, maxChars = 3500): string {
  return text.replace(/\s+/g, " ").trim().slice(0, maxChars);
}

export function htmlToCleanText(html: string, maxChars = 3500): string {
  const $ = cheerio.load(html);
  $("script, style, nav, footer, header, aside, svg, img, form").remove();
  return cleanTextSnippet($.text(), maxChars);
}

export function findClosedSignal(text: string): string | null {
  const normalized = text.toLowerCase().replace(/\s+/g, " ");
  for (const phrase of CLOSED_PHRASES) {
    if (normalized.includes(phrase)) return phrase;
  }
  return null;
}

export function extractRequiredYears(text: string): number | null {
  const patterns = [
    /(?:mínimo\s+|minimo\s+|al menos\s+|at least\s+|\+\s*)?(\d{1,2})\s*(?:\+|a\s*\d{1,2}|-\s*\d{1,2})?\s*(?:años|anos|years|yrs)\s+(?:de\s+(?:\w+\s+){0,2}experiencia|of\s+(?:\w+\s+){0,3}experience|exp\b)/gi,
    /(?:experiencia|experience)\s*(?:mínima|minima|comprobable|previa|requerida|de|of|:)?\s*(?:de\s+|al menos\s+|at least\s+)?(?:\+\s*)?(\d{1,2})\s*\+?\s*(?:años|anos|years|yrs)/gi,
  ];

  let maxFound: number | null = null;
  for (const regex of patterns) {
    for (const match of text.matchAll(regex)) {
      const years = Number(match[1]);
      // Ignoramos >= 10 porque suele ser antigüedad de la empresa
      if (years > 0 && years <= 9) {
        maxFound = maxFound === null ? years : Math.max(maxFound, years);
      }
    }
  }
  return maxFound;
}

function hasExcludedTitle(titleLower: string): boolean {
  if (EXCLUDED_TITLE_WORDS.some((w) => titleLower.includes(w))) return true;
  return EXCLUDED_TITLE_BOUNDARY_RE.test(titleLower);
}

export function hasDisqualifyingSignal(
  title: string,
  location: string,
  cleanDescription: string,
): boolean {
  const titleLower = title.toLowerCase();
  const locLower = location.toLowerCase();
  const fullText = `${titleLower} ${cleanDescription.toLowerCase()}`;

  if (findClosedSignal(fullText)) return true;
  if (CANDIDATE_SEEKING_PHRASES.some((phrase) => fullText.includes(phrase))) {
    return true;
  }
  if (PORTUGUESE_BRAZIL_SIGNALS.some((signal) => fullText.includes(signal))) {
    return true;
  }

  const requiredYears = extractRequiredYears(fullText);
  if (requiredYears !== null && requiredYears > MAX_REQUIRED_YEARS) {
    return true;
  }

  if (hasExcludedTitle(titleLower)) return true;
  if (EXCLUDED_LOCATIONS.some((loc) => locLower.includes(loc))) return true;

  return false;
}

export function matchesLocalFilter(
  title: string,
  location: string,
  cleanDescription: string,
): boolean {
  if (hasDisqualifyingSignal(title, location, cleanDescription)) return false;

  const fullText = `${title} ${cleanDescription}`.toLowerCase();
  return CORE_KEYWORDS.some((kw) => fullText.includes(kw));
}

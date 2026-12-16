import * as cheerio from "cheerio";
import { findClosedSignal } from "./filters/job-filter.js";
import { BROWSER_HEADERS } from "./lib/http.js";

// URLs genéricas donde no tiene sentido chequear cierre individual
export const SKIP_CHECK_URLS = new Set(["https://whatido.tech/ofertas.html"]);

export interface OpenCheckResult {
  open: boolean;
  verified: boolean;
  reason?: string;
  extractedText?: string;
  resolvedUrl?: string;
}

export async function checkJobUrlIsOpen(url: string): Promise<OpenCheckResult> {
  if (
    !url ||
    !url.startsWith("http") ||
    SKIP_CHECK_URLS.has(url) ||
    url.includes("mail.google.com") ||
    url.includes("notifications.googleapis.com")
  ) {
    return { open: true, verified: false };
  }

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: BROWSER_HEADERS,
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
    });

    // Eliminada o vencida definitivamente
    if (res.status === 404 || res.status === 410) {
      return { open: false, verified: true, reason: `HTTP ${res.status} (aviso eliminado o vencido)` };
    }

    // Bloqueo anti-bot o login requerido: no asumimos que esté cerrada
    if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 999) {
      return { open: true, verified: false };
    }

    if (!res.ok) {
      return { open: true, verified: false };
    }

    // Si redirigió a la home de empleos o a una URL marcada como expirada
    const finalUrl = res.url.toLowerCase();
    if (
      finalUrl.includes("expired=true") ||
      finalUrl.includes("job-not-found") ||
      finalUrl.includes("aviso-finalizado")
    ) {
      return { open: false, verified: true, reason: "Redirección a página de aviso vencido" };
    }

    if (
      finalUrl.includes("/authwall") ||
      finalUrl.includes("/uas/login") ||
      finalUrl.includes("/login")
    ) {
      return { open: true, verified: false };
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html")) {
      return { open: true, verified: false };
    }

    const html = await res.text();
    const $ = cheerio.load(html);
    $("script, style, noscript").remove();

    // Selector específico de LinkedIn para vacantes cerradas
    if ($(".closed-job, .jobs-details-top-card__apply-error").length > 0) {
      return { open: false, verified: true, reason: "Marcada como cerrada en LinkedIn" };
    }

    const visibleText = $.text();
    const closedPhrase = findClosedSignal(visibleText);
    if (closedPhrase) {
      return { open: false, verified: true, reason: `Detectado en la página: "${closedPhrase}"` };
    }

    // Remover navegación y elementos auxiliares para no enviar ruido al modelo
    $("nav, footer, header, aside, svg, form").remove();

    const jobBody = $(
      ".show-more-less-html__markup, .description__text, .box_detail, main, article",
    )
      .first()
      .text()
      .trim();
    const extractedText = (jobBody || $.text())
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 2500);

    const extractedLower = extractedText.toLowerCase();
    const isAuthWall =
      !jobBody &&
      (extractedLower.includes("authwall") ||
        ((extractedLower.includes("sign in") || extractedLower.includes("iniciar sesión")) &&
          (extractedLower.includes("join linkedin") || extractedLower.includes("unirse"))));

    if (isAuthWall || extractedText.length < 40) {
      return { open: true, verified: false, resolvedUrl: res.url };
    }

    return { open: true, verified: true, extractedText, resolvedUrl: res.url };
    
  } catch {
    // Timeout o error de red puntual: dejamos seguir para no perder ofertas válidas
    return { open: true, verified: false };
  }
}
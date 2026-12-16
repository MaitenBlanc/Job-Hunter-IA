import { createHash } from "node:crypto";

const REDIRECT_PARAM_KEYS = ["url", "q", "u", "adurl", "dest", "continue"];
const TRACKING_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
  "trk",
  "refId",
  "trackingId",
  "position",
  "pageNum",
];

export function hashJobUrl(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 16);
}

export function normalizeJobUrl(rawUrl: string): string | null {
  try {
    let current = new URL(rawUrl.trim());

    // Desempaqueta redirecciones de Google/Serper (/goto, /url, /aclk)
    for (let hop = 0; hop < 3; hop++) {
      if (
        !/(^|\.)google\.[a-z.]+$/i.test(current.hostname) ||
        !/^\/(goto|url|aclk)\b/i.test(current.pathname)
      ) {
        break;
      }

      const target = REDIRECT_PARAM_KEYS
        .map((key) => current.searchParams.get(key))
        .find((val) => val && /^https?:\/\//i.test(val));

      if (!target) return null;
      current = new URL(target);
    }

    if (/(^|\.)google\.[a-z.]+$/i.test(current.hostname)) {
      return null;
    }

    if (current.protocol !== "http:" && current.protocol !== "https:") {
      return null;
    }

    current.hash = "";

    if (current.hostname.includes("linkedin.com")) {
      current.search = "";
    } else if (current.hostname.includes("indeed.com")) {
      const jk = current.searchParams.get("jk") ?? current.searchParams.get("vjk");
      if (
        jk &&
        (/\/(viewjob|rc\/clk|m\/viewjob)/i.test(current.pathname) ||
          current.searchParams.has("vjk"))
      ) {
        return `https://${current.hostname}/viewjob?jk=${encodeURIComponent(jk)}`;
      }
      for (const param of TRACKING_PARAMS) {
        current.searchParams.delete(param);
      }
    } else {
      for (const param of TRACKING_PARAMS) {
        current.searchParams.delete(param);
      }
    }

    return current.toString();
  } catch {
    return null;
  }
}

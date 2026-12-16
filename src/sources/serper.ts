export interface SerperOrganicItem {
  title: string;
  link: string;
  snippet?: string;
  date?: string;
}

interface SerperResponse {
  organic?: SerperOrganicItem[];
}

export async function searchSerper(
  query: string,
  options: { tbs?: string; num?: number } = {},
): Promise<SerperOrganicItem[]> {
  const apiKey = process.env.SERPER_API_KEY?.trim();
  if (!apiKey) return [];

  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      q: query,
      gl: "ar",
      hl: "es",
      tbs: options.tbs ?? "qdr:w",
      num: options.num ?? 10,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Error consultando Serper (${res.status}): ${body}`);
  }

  const data = (await res.json()) as SerperResponse;
  return data.organic ?? [];
}

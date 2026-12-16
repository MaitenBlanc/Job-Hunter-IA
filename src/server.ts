import "dotenv/config";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import {
  loadMatches,
  updateMatchStatus,
} from "./repositories/jobs-repo.js";
import { getSearchAvailability, runJobSearch } from "./runner.js";
import { pruneClosedPendingMatches } from "./services/maintenance.js";
import type { SavedMatch } from "./types.js";

const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_HTML = path.resolve("public/index.html");
let isCleaning = false;
const VALID_STATUSES = new Set<SavedMatch["status"]>(["pending", "applied", "discarded"]);

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString("utf-8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const method = req.method ?? "GET";

    if (method === "GET" && url.pathname === "/") {
      const html = await readFile(PUBLIC_HTML, "utf-8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (method === "GET" && url.pathname === "/api/status") {
      sendJson(res, 200, await getSearchAvailability());
      return;
    }

    if (method === "GET" && url.pathname === "/api/matches") {
      sendJson(res, 200, await loadMatches());
      return;
    }

    if (method === "POST" && url.pathname === "/api/search") {
      const availability = await getSearchAvailability();
      if (!availability.canSearch) {
        sendJson(res, availability.isRunning ? 409 : 429, {
          ok: false,
          availability,
        });
        return;
      }

      const result = await runJobSearch();
      sendJson(res, result.ok ? 200 : 429, result);
      return;
    }

    if (method === "POST" && url.pathname === "/api/matches/cleanup") {
      if (isCleaning) {
        sendJson(res, 409, { error: "Ya hay una verificación de vencidas en curso." });
        return;
      }

      isCleaning = true;
      try {
        const result = await pruneClosedPendingMatches();
        sendJson(res, 200, result);
      } finally {
        isCleaning = false;
      }
      return;
    }

    if (method === "PATCH" && url.pathname.startsWith("/api/matches/")) {
      const id = decodeURIComponent(url.pathname.replace("/api/matches/", ""));
      const body = await readBody(req);
      const status = body.status as SavedMatch["status"];

      if (!VALID_STATUSES.has(status)) {
        sendJson(res, 400, { error: "Estado inválido" });
        return;
      }

      const updated = await updateMatchStatus(id, status);
      if (!updated) {
        sendJson(res, 404, { error: "Oferta no encontrada" });
        return;
      }

      sendJson(res, 200, updated);
      return;
    }

    sendJson(res, 404, { error: "Ruta no encontrada" });
  } catch (err) {
    console.error("Error en servidor:", err);
    sendJson(res, 500, { error: "Error interno del servidor" });
  }
});

server.listen(PORT, () => {
  console.log(`Job Hunter Web disponible en http://localhost:${PORT}`);
});
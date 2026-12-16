import "dotenv/config";
import { runJobSearch } from "./runner.js";

async function main() {
  const result = await runJobSearch();

  if (!result.ok && result.analyzed === 0) {
    console.warn(result.availability.reason ?? "No se pudo ejecutar la búsqueda.");
    return;
  }

  console.log(`\n=== COINCIDENCIAS ENCONTRADAS (${result.newMatches}) ===\n`);
  for (const match of result.matches) {
    console.log(`[${match.matchScore}/100] ${match.title} — ${match.company}`);
    console.log(
      `  Seniority: ${match.seniority} | Modalidad: ${match.modality} | Inglés: ${match.englishLevel}`,
    );
    console.log(`  Stack: ${match.stack.join(", ")}`);
    console.log(`  Motivo: ${match.reason}`);
    console.log(`  URL: ${match.url}\n`);
  }

  console.log(
    `Analizadas: ${result.analyzed} de ${result.totalCandidates} nuevas. Guardado en data/matches.json.`,
  );
}

main().catch(console.error);
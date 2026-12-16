import { z } from "zod";

export const JobAnalysisSchema = z.object({
  matchScore: z.number().int().min(0).max(100),
  seniority: z.enum(["trainee", "junior", "semi-senior", "senior", "unknown"]),
  minYearsExperience: z.number().int().min(0).max(20).nullable(),
  modality: z.enum(["remote", "hybrid", "onsite", "unknown"]),
  englishLevel: z.enum(["none", "basic", "intermediate", "advanced", "unknown"]),
  stack: z.array(z.string()).max(8),
  missingSkills: z.array(z.string()).max(5),
  reason: z.string().max(160),
  shouldApply: z.boolean(),
});

export type JobAnalysis = z.infer<typeof JobAnalysisSchema>;

export const JobBatchItemSchema = JobAnalysisSchema.extend({
  index: z.number().int().min(0),
});

export const JobBatchAnalysisSchema = z.object({
  results: z.array(JobBatchItemSchema),
});

export type JobBatchAnalysis = z.infer<typeof JobBatchAnalysisSchema>;

export const MY_PROFILE = `
- Seniority: Trainee, Junior, SSR (~1+ año exp IT + 3er año Lic. Sistemas; acepta SSR < 4 años).
- Roles: Full Stack, Front End, Back End, CMS/Web (Drupal/Payload/Moodle), QA Automation (Cypress).
- Modalidad: Remoto (Argentina/LATAM/Worldwide) o Híbrido Argentina.
- Stack fuerte: TS, JS, Angular, React, Next.js, Java, Spring Boot, Node.js, NestJS, Python.
- DB/Infra/Otros: PostgreSQL, MySQL, MongoDB, SQL, REST, microservicios, Kafka, Docker, Git, GitHub Actions, Cypress, Drupal, Payload, Moodle, Tiendanube, Deyel, Power BI, PHP, C#/.NET.
- Idiomas: Español nativo, Inglés B2.1 (básico/intermedio OK; bajar puntaje si exige nativo/C2 estricto).

DESCARTE (shouldApply=false, matchScore<40):
- Senior/Staff/Principal/Lead/Architect o +5 años exp.
- Solo EE.UU./Canadá/UE sin LATAM/Worldwide.
- Stacks ajenos (iOS nativo, COBOL, SAP ABAP, Embedded C).
- Búsqueda cerrada/pausada/vencida o post de candidato buscando empleo (shouldApply=false, matchScore=0).
`.trim();
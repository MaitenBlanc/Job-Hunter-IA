import type { JobSource } from "../types.js";
import { fetchArgentinaPortals } from "./argentina-portals.js";
import { fetchComputrabajoJobs } from "./computrabajo.js";
import { createEmailJobSource } from "./email.js";
import { fetchGetOnBrdJobs } from "./getonbrd.js";
import { fetchGoogleSheetJobs } from "./google-sheet.js";
import { fetchLinkedInCandidates } from "./linkedin-jobs.js";
import { fetchLinkedInPosts } from "./linkedin-posts.js";
import { fetchWhatIdoJobs } from "./whatido.js";

export const JOB_SOURCES: JobSource[] = [
  { name: "Get on Board", skipOpenCheck: true, fetch: fetchGetOnBrdJobs },
  { name: "whatIDO", fetch: fetchWhatIdoJobs },
  { name: "Computrabajo", fetch: fetchComputrabajoJobs },
  { name: "LinkedIn Empleos", skipOpenCheck: true, fetch: fetchLinkedInCandidates },
  { name: "Portales AR + Indeed", fetch: fetchArgentinaPortals },
  { name: "Google Sheet IT", fetch: fetchGoogleSheetJobs },
  {
    get name() {
      return `Email (${process.env.EMAIL_MAILBOX || "Alertas-IT"})`;
    },
    preferWebEnrichment: true,
    priorityAll: true,
    fetch: createEmailJobSource,
  },
  { name: "LinkedIn Posts", fetch: fetchLinkedInPosts },
];

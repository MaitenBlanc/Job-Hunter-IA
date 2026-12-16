import * as cheerio from "cheerio";
import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import { hasDisqualifyingSignal, matchesLocalFilter } from "../filters/job-filter.js";
import { hashJobUrl, normalizeJobUrl } from "../lib/url.js";
import type { CollectedSourceResult, RawJob } from "../types.js";

const JOB_LINK_PATTERNS = [
  /linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/i,
  /bumeran\.com\.ar\/empleos\//i,
  /zonajobs\.com\.ar\/empleos\//i,
  /computrabajo\.com\/ofertas-de-trabajo\//i,
  /indeed\.com\/(?:viewjob|rc\/clk|m\/viewjob)/i,
  /getonbrd\.com\/jobs\//i,
  /empleosit\.com\.ar\//i,
  /whatido\.tech\//i,
  /boards\.greenhouse\.io\//i,
  /jobs\.lever\.co\//i,
  /jobs\.ashbyhq\.com\//i,
  /hiringroom\.com\//i,
];

const EMAIL_JOB_CLICK_PATTERNS = [
  /^https?:\/\/notifications\.googleapis\.com\/email\/redirect/i,
  /^https?:\/\/delivery\.bumeran\.com\//i,
  /^https?:\/\/[^/]*whatjobs\.com\/jbe__cpl__/i,
  /^https?:\/\/[^/]*trabajo\.org\/track\.php/i,
];

const NON_JOB_LINK_PATTERN =
  /(?:play\.google\.com|apps\.apple\.com|candidato\.ar\.computrabajo\.com\/Candidate|linkedin\.com\/comm\/(?:feed|messaging|mynetwork|notifications|me|premium)|trabajo\.org\/(?:alerts|empleo-)|whatjobs\.com\/(?:jbeTracking|jbe_dashboard|member))/i;

const GENERIC_CTA_PATTERN =
  /^(?:ver\s+(?:oferta|aviso|empleo|vacante|m[áa]s|detalles)|postular(?:me|se)?|aplicar(?:\s+ahora)?|ir\s+al\s+aviso|click\s+aqu[íi])$/i;

const NON_JOB_ANCHOR_PATTERN =
  /^(?:pol[íi]tica de privacidad|t[ée]rminos|condiciones|gestion[aá]r?\s+(?:tu\s+)?alerta|gestionar\s+preferencias|administrar?\s+alertas?|configurar\s+alertas?|explora(?:r)?\s+empleos|anular\s+(?:la\s+)?suscripci[óo]n|darme de baja|desuscribir|unsubscribe|ayuda|centro de ayuda|ver m[áa]s ofertas|sube tu cv|ver la comparaci[óo]n|probar premium|ver visitas|empleo\s+.+\s+cerca de)/i;

const NON_JOB_SUBJECT_PATTERN =
  /(?:han visitado tu perfil|viewed your profile|visualiz[aá] c[óo]mo te destacas|invitaci[óo]n a conectar)/i;

type PostProcessAction = "read" | "trash" | "none";

export interface EmailFetchResult {
  jobs: RawJob[];
  autoProcessedUids: number[];
  jobIdsByUid: Map<number, string[]>;
}

function getEmailConfig() {
  const user = process.env.EMAIL_USER?.trim();
  const pass = process.env.EMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  const host = process.env.EMAIL_HOST?.trim() || "imap.gmail.com";
  const mailbox = process.env.EMAIL_MAILBOX?.trim() || "Alertas-IT";
  const rawAction = process.env.EMAIL_AFTER_PROCESS?.trim().toLowerCase() ?? "read";
  const action: PostProcessAction =
    rawAction === "trash" || rawAction === "none" ? rawAction : "read";

  return { user, pass, host, mailbox, action };
}

function createImapClient(host: string, user: string, pass: string): ImapFlow {
  return new ImapFlow({
    host,
    port: 993,
    secure: true,
    auth: { user, pass },
    logger: false,
  });
}

function unwrapEmailTrackingUrl(rawHref: string): string {
  try {
    const parsed = new URL(rawHref.trim());
    if (parsed.hostname.includes("computrabajo.com")) {
      const target = parsed.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target)) return target;
    }
  } catch {
    return rawHref;
  }
  return rawHref;
}

export function canonicalizeEmailLink(rawHref: string): { id: string; url: string } | null {
  const unwrapped = unwrapEmailTrackingUrl(rawHref);
  if (NON_JOB_LINK_PATTERN.test(unwrapped)) return null;

  const liMatch = unwrapped.match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/i);
  if (liMatch) {
    return {
      id: `linkedin-job-${liMatch[1]}`,
      url: `https://www.linkedin.com/jobs/view/${liMatch[1]}`,
    };
  }

  const normalized = normalizeJobUrl(unwrapped);
  if (!normalized) return null;

  const isKnownPortal = JOB_LINK_PATTERNS.some((re) => re.test(normalized));
  const isClickTracker = EMAIL_JOB_CLICK_PATTERNS.some((re) => re.test(normalized));
  if (!isKnownPortal && !isClickTracker) return null;

  return {
    id: `email-link-${hashJobUrl(normalized)}`,
    url: normalized,
  };
}

function redactPersonalInfo(text: string, userEmail: string): string {
  const escaped = userEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .replace(new RegExp(escaped, "gi"), "[correo]")
    .replace(/\s+/g, " ")
    .trim();
}

function parseEmailMessage(
  parsed: ParsedMail,
  uid: number,
  userEmail: string,
  seenIds: Set<string>,
  addedIds: Set<string>,
): RawJob[] {
  const subject = parsed.subject?.trim() || "Alerta de empleo por correo";
  const from = parsed.from?.text?.replace(/<.*>/, "").trim() || "Correo";
  const html = typeof parsed.html === "string" ? parsed.html : "";
  const plainText = redactPersonalInfo(parsed.text ?? "", userEmail);
  const extracted: RawJob[] = [];
  let foundPortalLinksInHtml = false;

  if (html) {
    const $ = cheerio.load(html);
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href") ?? "";
      const canonical = canonicalizeEmailLink(href);
      if (!canonical) return;
      foundPortalLinksInHtml = true;

      const anchorText = $(el).text().replace(/\s+/g, " ").trim();
      if (anchorText.length < 4 || NON_JOB_ANCHOR_PATTERN.test(anchorText)) return;
      if (seenIds.has(canonical.id) || addedIds.has(canonical.id)) return;

      const isUsefulAnchor =
        anchorText.length >= 6 && !GENERIC_CTA_PATTERN.test(anchorText);
      const title = isUsefulAnchor ? anchorText : subject;
      const rowText =
        $(el).closest("tr, li").text().trim() ||
        $(el).closest("div").text().trim();
      const snippet = redactPersonalInfo(`${title} — ${rowText}`, userEmail).slice(0, 1200);

      if (hasDisqualifyingSignal(title, "Argentina / Remoto", snippet)) return;

      addedIds.add(canonical.id);
      extracted.push({
        id: canonical.id,
        title: title.slice(0, 140),
        company: `Mail (${from})`,
        url: canonical.url,
        location: "Argentina / Remoto",
        cleanDescription: snippet,
      });
    });
  }

  if (
    !foundPortalLinksInHtml &&
    extracted.length === 0 &&
    plainText.length >= 80 &&
    !NON_JOB_SUBJECT_PATTERN.test(subject)
  ) {
    const msgKey =
      parsed.messageId || `${subject}-${parsed.date?.toISOString() ?? uid}`;
    const id = `email-msg-${hashJobUrl(msgKey)}`;

    if (
      !seenIds.has(id) &&
      !addedIds.has(id) &&
      matchesLocalFilter(subject, "Argentina / Remoto", plainText)
    ) {
      const gmailUrl = parsed.messageId
        ? `https://mail.google.com/mail/u/0/#search/rfc822msgid:${encodeURIComponent(parsed.messageId)}`
        : "https://mail.google.com/mail/u/0/#inbox";

      addedIds.add(id);
      extracted.push({
        id,
        title: subject,
        company: `Mail (${from})`,
        url: gmailUrl,
        location: "Ver en correo",
        cleanDescription: plainText.slice(0, 3500),
      });
    }
  }

  return extracted;
}

export async function fetchEmailJobs(seenIds: Set<string>): Promise<EmailFetchResult> {
  const { user, pass, host, mailbox, action } = getEmailConfig();

  if (!user || !pass) {
    console.info("Email: omitido (falta EMAIL_USER o EMAIL_APP_PASSWORD en .env).");
    return { jobs: [], autoProcessedUids: [], jobIdsByUid: new Map() };
  }

  const client = createImapClient(host, user, pass);
  const jobs: RawJob[] = [];
  const autoProcessedUids: number[] = [];
  const jobIdsByUid = new Map<number, string[]>();
  const addedIds = new Set<string>();

  try {
    await client.connect();
    const lock = await client.getMailboxLock(mailbox, { readOnly: true });

    try {
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const criteria = action === "none" ? { since } : { seen: false };
      const searchResult = await client.search(criteria, { uid: true });
      const uids = Array.isArray(searchResult) ? searchResult.slice(-50) : [];

      if (uids.length === 0) {
        return { jobs: [], autoProcessedUids: [], jobIdsByUid };
      }

      for await (const msg of client.fetch(uids, { source: true }, { uid: true })) {
        if (!msg.source) continue;

        const parsed = await simpleParser(msg.source);
        const extracted = parseEmailMessage(parsed, msg.uid, user, seenIds, addedIds);

        if (extracted.length === 0) {
          autoProcessedUids.push(msg.uid);
        } else {
          jobIdsByUid.set(
            msg.uid,
            extracted.map((job) => job.id),
          );
          jobs.push(...extracted);
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  return { jobs, autoProcessedUids, jobIdsByUid };
}

export async function finalizeProcessedEmails(uids: number[]): Promise<void> {
  const uniqueUids = [...new Set(uids)];
  if (uniqueUids.length === 0) return;

  const { user, pass, host, mailbox, action } = getEmailConfig();
  if (!user || !pass || action === "none") return;

  const client = createImapClient(host, user, pass);
  const range = uniqueUids.join(",");

  try {
    await client.connect();
    const lock = await client.getMailboxLock(mailbox);

    try {
      await client.messageFlagsAdd(range, ["\\Seen"], { uid: true });

      if (action === "trash") {
        const mailboxes = await client.list();
        const trashBox = mailboxes.find((box) => box.specialUse === "\\Trash");

        if (trashBox) {
          await client.messageMove(range, trashBox.path, { uid: true });
          console.log(`Email: ${uniqueUids.length} correo(s) movidos a ${trashBox.path}.`);
        } else {
          console.warn(
            "Email: no se encontró la carpeta Papelera (\\Trash); quedaron marcados como leídos.",
          );
        }
      } else {
        console.log(`Email: ${uniqueUids.length} correo(s) marcados como leídos.`);
      }
    } finally {
      lock.release();
    }
  } catch (err) {
    console.error("Error actualizando estado de correos procesados:", err);
  } finally {
    await client.logout().catch(() => {});
  }
}

export async function createEmailJobSource(
  seenIds: Set<string>,
): Promise<CollectedSourceResult> {
  const { jobs, autoProcessedUids, jobIdsByUid } = await fetchEmailJobs(seenIds);

  return {
    jobs,
    finalize: async (handledJobIds: Set<string>) => {
      const completedUids = [...autoProcessedUids];
      for (const [uid, ids] of jobIdsByUid.entries()) {
        if (ids.every((id) => handledJobIds.has(id))) {
          completedUids.push(uid);
        }
      }
      await finalizeProcessedEmails(completedUids);
    },
  };
}

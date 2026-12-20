/**
 * Commitments extracted from staff -> guest messages. Pure logic, no I/O.
 *
 * A "commitment" is a promise staff made in an OUTBOUND message ("we'll send a
 * driver at 9am", "I'll fix the AC tomorrow", "late checkout 2pm confirmed").
 * This module holds the deterministic heuristic extractor (EN / ID / RU) and the
 * parser for the optional AI path. All times are Asia/Makassar (WITA, UTC+8, no DST).
 */
import { parseModelJson } from "@/lib/ai/parse-model-json";

export const WITA_OFFSET_MIN = 8 * 60;
const MIN = 60_000;

export interface ExtractedCommitment {
  text: string;
  dueAt: Date | null;
  confidence: number;
  extractedBy: "ai" | "heuristic";
}

export const COMMITMENT_STATUSES = ["open", "done", "dismissed"] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];

/** Only staff-authored outbound messages may create commitments. */
export function isStaffOutbound(msg: { direction: string; isStaff: boolean }): boolean {
  return msg.direction === "outbound" && msg.isStaff;
}

// ── WITA helpers ────────────────────────────────────────────────────────────
interface LocalParts { y: number; m: number; d: number; h: number; min: number; dow: number }
function localParts(date: Date): LocalParts {
  const l = new Date(date.getTime() + WITA_OFFSET_MIN * MIN);
  return { y: l.getUTCFullYear(), m: l.getUTCMonth(), d: l.getUTCDate(), h: l.getUTCHours(), min: l.getUTCMinutes(), dow: l.getUTCDay() };
}
function fromLocal(y: number, m: number, d: number, h: number, min: number): Date {
  return new Date(Date.UTC(y, m, d, h, min) - WITA_OFFSET_MIN * MIN);
}
function addDaysLocal(p: LocalParts, days: number): { y: number; m: number; d: number } {
  const t = new Date(Date.UTC(p.y, p.m, p.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
}

// ── Vocabulary ──────────────────────────────────────────────────────────────
const L = "[\\p{L}\\p{N}]";
const NB = `(?<!${L})`; // no letter/digit before (unicode-safe \b)
const NA = `(?!${L})`;
const re = (src: string) => new RegExp(src, "iu");

const WEAK = re(
  `${NB}(happy to|glad to|let me know|please let|feel free|don't hesitate|hope you|senang|silakan hubungi|jangan ragu|рад[аы]? помочь|дайте знать|обращайтесь)`,
);
/** Verb-based promises: a commitment even without a time. */
const STRONG = re(
  `${NB}(we'll|we will|i'll|i will|we're going to|i'm going to|we are going to|let me (?:arrange|send|fix|get|organi[sz]e)|we can arrange|i can arrange|` +
    `kami (?:akan )?(?:kirim|antar|jemput|perbaiki|siapkan|atur|bawa|hubungi)|saya (?:akan )?(?:kirim|antar|jemput|perbaiki|siapkan|atur|bawa|cek|hubungi)|` +
    `(?:мы|я) (?:вам )?(?:пришл|отправ|привез|привёз|подъед|приед|сдела|почин|исправ|организ|подготов|заберем|заберём|заберу|позвон|проверим|проверю|свяж|принес|замен)|` +
    `починим|сделаем|пришлём|пришлем|организуем)`,
);
/** Generic confirmations: only a commitment when a time/day is present. */
const GENERIC = re(
  `${NB}(confirmed|arranged|scheduled|booked|will be (?:sent|ready|there|done|fixed|arranged|delivered|available)|akan|sudah (?:kami )?(?:konfirmasi|dikonfirmasi)|dikonfirmasi|` +
    `подтвержд[а-яё]+|будет (?:готов[а-яё]*|отправлен[а-яё]*|сделан[а-яё]*|доставлен[а-яё]*)|договорились)`,
);

const WEEKDAYS: Array<[RegExp, number]> = [
  [re(`${NB}(?:on |this |next |hari |в |во |на )?(sunday|minggu|воскресень[ея])${NA}`), 0],
  [re(`${NB}(?:on |this |next |hari |в |во |на )?(monday|senin|понедельник)${NA}`), 1],
  [re(`${NB}(?:on |this |next |hari |в |во |на )?(tuesday|selasa|вторник)${NA}`), 2],
  [re(`${NB}(?:on |this |next |hari |в |во |на )?(wednesday|rabu|сред[ауы])${NA}`), 3],
  [re(`${NB}(?:on |this |next |hari |в |во |на )?(thursday|kamis|четверг)${NA}`), 4],
  [re(`${NB}(?:on |this |next |hari |в |во |на )?(friday|jumat|jum'at|пятниц[ауы])${NA}`), 5],
  [re(`${NB}(?:on |this |next |hari |в |во |на )?(saturday|sabtu|суббот[ауы])${NA}`), 6],
];

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?。])\s+|\n+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

interface ParsedTime { h: number; min: number; explicit: boolean }

function periodOf(s: string): "morning" | "afternoon" | "evening" | "noon" | null {
  if (re(`${NB}(evening|tonight|malam|вечер[а-яё]*)${NA}`).test(s)) return "evening";
  if (re(`${NB}(afternoon|siang|sore|днём|днем|дня)${NA}`).test(s)) return "afternoon";
  if (re(`${NB}(morning|pagi|утр[а-яё]*)${NA}`).test(s)) return "morning";
  if (re(`${NB}(noon|midday|полдень)${NA}`).test(s)) return "noon";
  return null;
}

function parseClock(s: string): ParsedTime | null {
  // 1) 12h with am/pm: "9am", "2:30 pm"
  const ap = /(?<![\p{L}\p{N}.:])(1[0-2]|0?[1-9])(?:[:.]([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)(?![\p{L}])/iu.exec(s);
  if (ap) {
    let h = Number(ap[1]);
    const pm = ap[3].toLowerCase().startsWith("p");
    if (pm && h < 12) h += 12;
    if (!pm && h === 12) h = 0;
    return { h, min: ap[2] ? Number(ap[2]) : 0, explicit: true };
  }
  // 2) 24h with colon: "14:00"
  const c24 = /(?<![\p{L}\p{N}.:])([01]?\d|2[0-3]):([0-5]\d)(?![\p{L}\p{N}:])/u.exec(s);
  if (c24) return { h: Number(c24[1]), min: Number(c24[2]), explicit: true };
  // 3) marker + hour: "at 9", "pukul 9.30", "jam 14", "в 9 утра", "к 18"
  const mk = /(?<![\p{L}\p{N}])(?:at|by|around|before|pukul|jam|sekitar|в|к|до|около)\s+([01]?\d|2[0-3])(?:[.:]([0-5]\d))?(?![\p{L}\p{N}]*[%$])(?![.,]?\d)(?!\s*(?:guests?|people|persons?|nights?|orang|malam|человек|ночей|дней))/iu.exec(s);
  if (mk) {
    let h = Number(mk[1]);
    const min = mk[2] ? Number(mk[2]) : 0;
    const per = periodOf(s);
    if (h < 12 && (per === "evening" || per === "afternoon")) h += 12;
    else if (h >= 1 && h <= 6 && per === null) h += 12; // bare "at 2" in a stay context = afternoon
    return { h, min, explicit: true };
  }
  return null;
}

/**
 * Parse a due time out of one sentence. Returns null when the sentence carries
 * no time/day reference at all.
 */
export function parseDueAt(sentence: string, sentAt: Date): Date | null {
  const s = sentence;
  const now = localParts(sentAt);

  // Relative: "in 2 hours", "dalam 30 menit", "через час"
  const rel =
    re(`${NB}(?:in|dalam|через)\\s+(\\d+|an?|half an|pol|час)\\s*(hours?|hrs?|minutes?|mins?|jam|menit|час[а-яё]*|минут[а-яё]*)?${NA}`).exec(s);
  if (rel) {
    const unit = (rel[2] ?? "").toLowerCase();
    const raw = rel[1].toLowerCase();
    const isHour = /^(hour|hr|jam|час)/u.test(unit) || raw === "час";
    const isMin = /^(min|menit|минут)/u.test(unit);
    if (isHour || isMin) {
      const n = /^\d+$/.test(raw) ? Number(raw) : raw.startsWith("half") ? 0.5 : 1;
      return new Date(sentAt.getTime() + n * (isHour ? 60 : 1) * MIN);
    }
  }

  let dayOffset: number | null = null;
  if (re(`${NB}(day after tomorrow|lusa|послезавтра)${NA}`).test(s)) dayOffset = 2;
  else if (re(`${NB}(tomorrow|besok|завтра)${NA}`).test(s)) dayOffset = 1;
  else if (re(`${NB}(today|tonight|hari ini|malam ini|nanti malam|сегодня)${NA}`).test(s)) dayOffset = 0;
  else {
    for (const [rx, dow] of WEEKDAYS) {
      if (rx.test(s)) {
        dayOffset = ((dow - now.dow + 7) % 7) || 7;
        break;
      }
    }
  }

  let time = parseClock(s);
  if (!time) {
    const per = periodOf(s);
    if (per === "morning") time = { h: 9, min: 0, explicit: false };
    else if (per === "noon") time = { h: 12, min: 0, explicit: false };
    else if (per === "afternoon") time = { h: 14, min: 0, explicit: false };
    else if (per === "evening") time = { h: 19, min: 0, explicit: false };
    if (per && dayOffset === null) dayOffset = 0;
  }

  if (dayOffset === null && !time) return null;
  if (!time) time = { h: 17, min: 0, explicit: false }; // day only = end of working day

  if (dayOffset === null) {
    // time only: today if still ahead, else tomorrow
    const today = fromLocal(now.y, now.m, now.d, time.h, time.min);
    if (today.getTime() > sentAt.getTime()) return today;
    const t = addDaysLocal(now, 1);
    return fromLocal(t.y, t.m, t.d, time.h, time.min);
  }
  const t = addDaysLocal(now, dayOffset);
  return fromLocal(t.y, t.m, t.d, time.h, time.min);
}

/** Deterministic extractor. Works with no AI. Only call it for staff outbound text. */
export function extractCommitmentsHeuristic(text: string, sentAt: Date): ExtractedCommitment[] {
  const out: ExtractedCommitment[] = [];
  for (const sentence of splitSentences(text)) {
    if (sentence.length < 6 || sentence.endsWith("?")) continue;
    const strong = STRONG.test(sentence);
    const generic = GENERIC.test(sentence);
    if (!strong && !generic) continue;
    if (WEAK.test(sentence) && !parseClock(sentence)) continue;
    const dueAt = parseDueAt(sentence, sentAt);
    if (!strong && dueAt === null) continue; // generic confirmations need a time
    const confidence = strong ? (dueAt ? 0.85 : 0.55) : 0.65;
    out.push({ text: sentence.slice(0, 280), dueAt, confidence, extractedBy: "heuristic" });
    if (out.length >= 5) break;
  }
  return out;
}

// ── AI path (parsing only; the call lives in the service) ───────────────────
export const AI_SYSTEM_PROMPT =
  "You extract promises that hotel/villa STAFF made to a guest in ONE outbound message. " +
  'Return ONLY a JSON array (max 5) of {"text": string, "due": string|null}. "text" is the promise in the ' +
  'staff member\'s words, short. "due" is local Bali time (Asia/Makassar) as "YYYY-MM-DDTHH:mm", or null when no ' +
  "time is given. Resolve relative words (tomorrow, 9am) from the message timestamp provided. Questions, greetings, " +
  "thanks and generic politeness are NOT promises. Return [] when there is no promise.";

export function aiUserPrompt(text: string, sentAt: Date): string {
  const p = localParts(sentAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${p.y}-${pad(p.m + 1)}-${pad(p.d)}T${pad(p.h)}:${pad(p.min)}`;
  return `Message sent at ${stamp} (Asia/Makassar):\n"""\n${text.slice(0, 2000)}\n"""`;
}

/** Parse/validate the model's JSON. Returns null when the output is unusable (caller falls back). */
export function parseAiCommitments(content: string): ExtractedCommitment[] | null {
  let raw: unknown;
  try {
    raw = parseModelJson(content);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const out: ExtractedCommitment[] = [];
  for (const item of raw.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const o = item as { text?: unknown; due?: unknown };
    const text = typeof o.text === "string" ? o.text.trim().slice(0, 280) : "";
    if (text.length < 3) continue;
    let dueAt: Date | null = null;
    if (typeof o.due === "string") {
      const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(o.due.trim());
      if (m) {
        const d = fromLocal(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
        if (Number.isFinite(d.getTime())) dueAt = d;
      }
    }
    out.push({ text, dueAt, confidence: 0.8, extractedBy: "ai" });
  }
  return out;
}

// ── Attention helpers ───────────────────────────────────────────────────────
export const DUE_SOON_MS = 2 * 60 * 60 * 1000;
export type CommitmentUrgency = "overdue" | "due_soon" | "upcoming" | "no_due";
export function commitmentUrgency(dueAt: Date | null, now: Date): CommitmentUrgency {
  if (!dueAt) return "no_due";
  const diff = dueAt.getTime() - now.getTime();
  if (diff < 0) return "overdue";
  return diff <= DUE_SOON_MS ? "due_soon" : "upcoming";
}

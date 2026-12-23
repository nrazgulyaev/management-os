/** Pure logic of the guest inbox: saved replies, translation checks, task proposals, send times, payment words. */

export const LANGUAGES: Record<string, string> = {
  en: "English",
  id: "Indonesian",
  ru: "Russian",
  fr: "French",
  de: "German",
  es: "Spanish",
  it: "Italian",
  nl: "Dutch",
  zh: "Chinese",
  ja: "Japanese",
  ko: "Korean",
};

// --------------------------------------------------------------------------------------------
// Saved replies
// --------------------------------------------------------------------------------------------

export const REPLY_FIELDS = {
  guest_first_name: "the guest's first name",
  villa: "the villa name",
  check_in_date: "the arrival date",
  check_out_date: "the departure date",
  check_in_time: "the check-in time",
  check_out_time: "the check-out time",
  booking_code: "the booking code",
} as const;
export type ReplyField = keyof typeof REPLY_FIELDS;
export type ReplyValues = Partial<Record<ReplyField, string | null>>;

const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;
export const hasBraces = (text: string): boolean => text.includes("{{") || text.includes("}}");

/** The first field nobody knows, for the person who writes a saved reply. */
export function unknownField(content: string): string | null {
  for (const m of content.matchAll(FIELD)) if (!Object.hasOwn(REPLY_FIELDS, m[1])) return m[1] || "(empty)";
  return hasBraces(content.replace(FIELD, "")) ? "{{" : null;
}

/** All or nothing: a text with a hole in it is never handed to the reply box. */
export function renderSavedReply(content: string, values: ReplyValues): { ok: true; text: string } | { ok: false; error: string } {
  const unknown = unknownField(content);
  if (unknown) return { ok: false, error: `This saved reply has a field that does not exist: ${unknown}. Edit it first.` };
  const missing = new Set<string>();
  const text = content.replace(FIELD, (_, name: ReplyField) => {
    const v = values[name]?.trim();
    if (!v) missing.add(REPLY_FIELDS[name]);
    return v ?? "";
  });
  if (missing.size > 0) return { ok: false, error: `Not inserted: ${[...missing].join(", ")} is not known for this conversation.` };
  return { ok: true, text };
}

export const firstName = (name: string | null): string | null => name?.trim().split(/\s+/)[0] || null;

// --------------------------------------------------------------------------------------------
// Translation
// --------------------------------------------------------------------------------------------

const LINK = /https?:\/\/[^\s<>"')\]]+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|id|io|me|co|ru)\b(?:\/[^\s<>"')\]]*)?|[\w.+-]+@[\w-]+\.[\w.-]+/giu;
const CODE = /(?<![\p{L}\p{N}])(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9][A-Z0-9-]+(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])[A-Z]{6,}(?![\p{L}\p{N}])/gu;
const NUMBER = /\p{N}+(?:[:.,]\p{N}+)*/gu;

function exactParts(text: string): string {
  const links = (text.match(LINK) ?? []).map((l) => l.replace(/[.,;:!?]+$/, ""));
  const rest = text.replace(LINK, " ");
  const codes = rest.match(CODE) ?? [];
  const numbers = rest.replace(CODE, " ").match(NUMBER) ?? [];
  return JSON.stringify([links.sort(), codes.sort(), numbers.sort()]);
}

/** Numbers, links and codes must come out of a translation exactly as they went in. */
export const sameExactParts = (source: string, translated: string): boolean => exactParts(source) === exactParts(translated);

// --------------------------------------------------------------------------------------------
// Send later (the villas run on Bali time, UTC+8, no summer time)
// --------------------------------------------------------------------------------------------

export function parseBaliTime(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const at = new Date(`${value}:00+08:00`);
  // 31 February rolls over instead of failing.
  return Number.isNaN(at.getTime()) || baliInput(at) !== value ? null : at;
}

/** A value for <input type="datetime-local"> showing Bali time. */
export const baliInput = (at: Date): string => new Date(at.getTime() + 8 * 3_600_000).toISOString().slice(0, 16);

export function sendTimeProblem(at: Date | null, now = new Date()): string | null {
  if (!at) return "Pick a date and time.";
  if (at.getTime() < now.getTime() + 60_000) return "Pick a time at least a minute from now.";
  if (at.getTime() > now.getTime() + 365 * 86_400_000) return "Pick a time within a year.";
  return null;
}

// --------------------------------------------------------------------------------------------
// Task from a message
// --------------------------------------------------------------------------------------------

export type TaskCategory = "housekeeping" | "maintenance" | "guest_request" | "procurement";
export type TaskPriority = "low" | "normal" | "high" | "urgent";
export const TASK_CATEGORY_LABEL: Record<TaskCategory, string> = {
  maintenance: "Repair",
  housekeeping: "Cleaning",
  procurement: "Supplies",
  guest_request: "Guest request",
};

const word = (list: string) => new RegExp(`(?<!\\p{L})(${list})(?!\\p{L})`, "iu");
const URGENT = word("leak\\w*|flood\\w*|smoke|fire|sparks?|gas smell|no water|no power|no electricity|locked out|bocor|banjir|asap|kebakaran|mati lampu|протека\\p{L}*|затоп\\p{L}*|дым|пожар|нет воды|нет света");
const BROKEN = word("broken|broke|not working|doesn'?t work|isn'?t working|stopped working|clogged|blocked|no hot water|a/?c|air ?con\\w*|fridge|pump|shower|toilet|rusak|mati|tidak (bisa|berfungsi|jalan)|mampet|сломал\\p{L}*|не работает|засор\\p{L}*|кондиционер\\p{L}*|холодильник\\p{L}*");
const CLEANING = word("clean\\w*|dirty|towels?|sheets?|linen|trash|garbage|rubbish|ants|cockroach\\w*|bersih\\w*|kotor|handuk|sprei|sampah|semut|убор\\p{L}*|убрать|грязн\\p{L}*|полотен\\p{L}*|бель[её]|мусор\\p{L}*|тараканы|муравь\\p{L}*");
const SUPPLIES = word("soap|shampoo|toilet paper|drinking water|gallon|coffee|gas bottle|sabun|sampo|tisu|galon|мыл\\p{L}*|шампун\\p{L}*|туалетн\\p{L}* бумаг\\p{L}*|питьев\\p{L}* вод\\p{L}*");

/** Keywords only; the person confirms or changes everything. */
export function proposeTask(message: string): { category: TaskCategory; priority: TaskPriority; title: string } {
  const urgent = URGENT.test(message);
  const category: TaskCategory = urgent || BROKEN.test(message) ? "maintenance" : CLEANING.test(message) ? "housekeeping" : SUPPLIES.test(message) ? "procurement" : "guest_request";
  const priority: TaskPriority = urgent ? "urgent" : category === "maintenance" ? "high" : "normal";
  const line = message.replace(/\s+/g, " ").trim();
  const title = `${TASK_CATEGORY_LABEL[category]}: ${line.length > 80 ? `${line.slice(0, 79)}…` : line}`;
  return { category, priority, title };
}

// --------------------------------------------------------------------------------------------
// Payment
// --------------------------------------------------------------------------------------------

export type PaymentState = "paid" | "part" | "due" | "platform" | "none";

/** The balance rule of the unpaid-bookings signal: captured payments in the booking's currency. Minor units. */
export function paymentState(gross: number, captured: number, platformBooking: boolean): PaymentState {
  if (gross <= 0) return "none";
  if (gross - captured <= 50) return "paid";
  if (platformBooking && captured === 0) return "platform";
  return captured > 0 ? "part" : "due";
}

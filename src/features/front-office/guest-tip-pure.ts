/** One or two lines about a guest before they arrive, from stored facts only. Pure. */

export interface GuestFacts {
  /** Finished stays with the company before this one. */
  pastStays: number;
  lastVilla: string | null;
  /** YYYY-MM-DD */
  lastCheckOut: string | null;
  language: string | null;
  children: number;
  dietary: string | null;
  mobility: string | null;
  request: string | null;
  arrivalTime: string | null;
}

const MAX = 140;

function short(text: string | null): string | null {
  const s = text?.replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");
  if (!s) return null;
  return s.length > MAX ? `${s.slice(0, MAX - 1).trimEnd()}…` : s;
}

function languageName(value: string | null): string | null {
  const s = short(value);
  if (!s) return null;
  if (!/^[a-z]{2,3}([-_][a-z]{2,4})?$/i.test(s)) return s;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(s.slice(0, s.search(/[-_]|$/)).toLowerCase()) ?? s;
  } catch {
    return s;
  }
}

function ordinal(n: number): string {
  const tens = n % 100;
  const end = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${end}`;
}

export function guestTip(f: GuestFacts): string[] {
  const month = f.lastCheckOut
    ? new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${f.lastCheckOut.slice(0, 10)}T00:00:00Z`))
    : null;
  const last = [f.lastVilla, month].filter(Boolean).join(", ");
  const language = languageName(f.language);
  const who = [
    f.pastStays > 0 ? `${ordinal(f.pastStays + 1)} stay with you${last ? `, last time ${last}` : ""}` : null,
    language && language !== "English" ? `Prefers ${language}` : null,
    f.children > 0 ? `${f.children} ${f.children === 1 ? "child" : "children"}` : null,
    short(f.arrivalTime) ? `Arrives ${short(f.arrivalTime)}` : null,
  ];
  const needs = [
    short(f.request) ? `Asked: ${short(f.request)}` : null,
    short(f.dietary) ? `Food: ${short(f.dietary)}` : null,
    short(f.mobility) ? `Mobility: ${short(f.mobility)}` : null,
  ];
  return [who, needs].map((parts) => parts.filter(Boolean).join(". ")).filter(Boolean).map((line) => `${line}.`);
}

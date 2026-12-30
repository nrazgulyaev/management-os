import type { AcCount } from "@/features/villas/ac-pure";

/** What both sides agree to. Frozen and hashed when the agreement is sent to the owner. */
export interface AgreementTerms {
  number: string;
  startsOn: string;
  endsOn: string | null;
  noticeDays: number | null;
  /** 20 = 20%. */
  feePct: number;
  freeNights: number | null;
  included: string | null;
  special: string | null;
  company: { legalName: string | null; registrationNumber: string | null; taxId: string | null; address: string | null; signatoryName: string | null; signatoryTitle: string | null };
  owner: { name: string; company: string | null };
  villas: { id: string; code: string; name: string | null; complex: string; bedrooms: number; areaSqm: number | null; ac: AcCount[] }[];
  file: { name: string; sha256: string } | null;
}

export interface AgreementDates {
  status: "draft" | "sent" | "confirmed";
  startsOn: string;
  endsOn: string | null;
  terminatedOn: string | null;
}

export type AgreementState = "draft" | "sent" | "upcoming" | "active" | "ended";

/** The last day an agreement covers; null = no end. */
export function lastDay(a: Pick<AgreementDates, "endsOn" | "terminatedOn">): string | null {
  if (a.endsOn && a.terminatedOn) return a.endsOn < a.terminatedOn ? a.endsOn : a.terminatedOn;
  return a.terminatedOn ?? a.endsOn;
}

export function agreementState(a: AgreementDates, today: string): AgreementState {
  if (a.status !== "confirmed") return a.status;
  const last = lastDay(a);
  if (last && last < today) return "ended";
  return a.startsOn > today ? "upcoming" : "active";
}

export const STATE_WORDS: Record<AgreementState, string> = {
  draft: "Draft",
  sent: "Waiting for the owner",
  upcoming: "Confirmed, not started yet",
  active: "In force",
  ended: "Ended",
};

export function periodsOverlap(a: Omit<AgreementDates, "status">, b: Omit<AgreementDates, "status">): boolean {
  const aLast = lastDay(a);
  const bLast = lastDay(b);
  return (!bLast || a.startsOn <= bLast) && (!aLast || b.startsOn <= aLast);
}

/** What is still missing before an agreement can go to the owner, in words. */
export function missingForAgreement(t: AgreementTerms): string[] {
  const out: string[] = [];
  if (!t.company.legalName) out.push("the legal name of our company");
  if (!t.company.signatoryName) out.push("who signs for our company");
  if (t.villas.length === 0) out.push("a villa");
  const noArea = t.villas.filter((v) => !v.areaSqm).map((v) => v.code);
  if (noArea.length) out.push(`the area of ${noArea.join(", ")}`);
  return out;
}

/** The same terms always give the same text, whatever order the database returns the keys in. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`;

/** "20" or "17,5" → percent; null when it is not one. */
export function readPercent(raw: string): number | null {
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(raw.trim())) return null;
  const n = Number(raw.trim().replace(",", "."));
  return n <= 100 ? n : null;
}

export const FILE_MAX = 4 * 1024 * 1024;
/** Tells a PDF, JPEG or PNG by its first bytes, not by its name. */
export function fileKind(bytes: Uint8Array): "application/pdf" | "image/jpeg" | "image/png" | null {
  const starts = (...b: number[]) => b.every((x, i) => bytes[i] === x);
  if (starts(0x25, 0x50, 0x44, 0x46)) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  return null;
}

/** Steps from a new owner to a working cabinet. */
export interface OwnerPath {
  villas: number;
  /** Codes of villas without an area or an air conditioner count. */
  incomplete: string[];
  agreement: AgreementState | null;
  access: "open" | "invited" | null;
}
export type PathStep = { key: "villa" | "agreement" | "access" | "confirmed"; label: string; done: boolean; note: string };

export function pathSteps(p: OwnerPath): PathStep[] {
  const live = p.agreement === "active" || p.agreement === "upcoming";
  return [
    { key: "villa", label: "Villa", done: p.villas > 0 && p.incomplete.length === 0, note: p.villas === 0 ? "Not linked yet" : p.incomplete.length ? `Area or air conditioners missing: ${p.incomplete.join(", ")}` : p.villas === 1 ? "1 villa" : `${p.villas} villas` },
    { key: "agreement", label: "Agreement", done: p.agreement === "sent" || live, note: p.agreement === null ? "Not prepared" : p.agreement === "draft" ? "Draft, not sent" : p.agreement === "ended" ? "The last one has ended" : "Sent" },
    { key: "access", label: "Cabinet", done: p.access === "open", note: p.access === "open" ? "Access is open" : p.access === "invited" ? "Invited, not signed in yet" : "Not invited" },
    { key: "confirmed", label: "Confirmed", done: live, note: live ? STATE_WORDS[p.agreement as "active" | "upcoming"] : p.agreement === "sent" ? "Waiting for the owner" : "Not yet" },
  ];
}

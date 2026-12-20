/**
 * Villa compliance radar — pure logic: Bali-time "today", day counts,
 * expiry buckets and alert thresholds. No I/O.
 */

export const BALI_TZ = "Asia/Makassar";

export const CATEGORIES = ["permit", "licence", "lease", "insurance", "visa_kitas", "contract", "tax", "other"] as const;
export type ComplianceCategory = (typeof CATEGORIES)[number];
export const CATEGORY_LABEL: Record<ComplianceCategory, string> = {
  permit: "Permit",
  licence: "Licence",
  lease: "Lease",
  insurance: "Insurance",
  visa_kitas: "Visa / KITAS",
  contract: "Contract",
  tax: "Tax",
  other: "Other",
};
export const STATUSES = ["active", "renewing", "renewed", "archived"] as const;
export type ComplianceStatus = (typeof STATUSES)[number];

export type Bucket = "overdue" | "d30" | "d60" | "d90" | "later" | "none";
export const BUCKETS: Bucket[] = ["overdue", "d30", "d60", "d90", "later", "none"];
export const BUCKET_LABEL: Record<Bucket, string> = {
  overdue: "Overdue",
  d30: "Within 30 days",
  d60: "31 to 60 days",
  d90: "61 to 90 days",
  later: "Later",
  none: "No expiry set",
};

/** Calendar date (YYYY-MM-DD) in Bali for an instant. */
export function baliToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BALI_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Whole days from `today` to `expiry` (negative = overdue). Null when no expiry. */
export function daysUntil(expiry: string | null | undefined, today: string): number | null {
  if (!expiry || !isIsoDate(expiry)) return null;
  const a = Date.parse(`${today}T00:00:00Z`);
  const b = Date.parse(`${expiry}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function bucketOf(days: number | null): Bucket {
  if (days === null) return "none";
  if (days < 0) return "overdue";
  if (days <= 30) return "d30";
  if (days <= 60) return "d60";
  if (days <= 90) return "d90";
  return "later";
}

export interface RadarItem {
  /** Stable key: `register:<id>` or `<source>:<id>`. */
  key: string;
  source: "register" | "document" | "permit" | "lease" | "ownership" | "staff";
  registerId: string | null;
  villaId: string | null;
  villaName: string | null;
  category: ComplianceCategory;
  title: string;
  reference: string | null;
  expiry: string | null;
  status: ComplianceStatus;
  leadDays: number;
  responsibleUserId: string | null;
  /** Where to open / edit the source record. */
  href: string | null;
  /** Register rows only — prefill for the edit form. */
  extra?: { issuer: string | null; issuedOn: string | null; staffId: string | null; documentUrl: string | null; notes: string | null; staffName: string | null };
}

export interface RadarEntry extends RadarItem {
  days: number | null;
  bucket: Bucket;
}

/** Items that still need watching (renewed/archived register rows drop off the radar). */
export function isWatched(i: Pick<RadarItem, "status">): boolean {
  return i.status === "active" || i.status === "renewing";
}

export function toEntries(items: RadarItem[], today: string): RadarEntry[] {
  return items
    .filter(isWatched)
    .map((i) => {
      const days = daysUntil(i.expiry, today);
      return { ...i, days, bucket: bucketOf(days) };
    })
    .sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9) || a.title.localeCompare(b.title));
}

export function groupByBucket(entries: RadarEntry[]): Record<Bucket, RadarEntry[]> {
  const out = { overdue: [], d30: [], d60: [], d90: [], later: [], none: [] } as Record<Bucket, RadarEntry[]>;
  for (const e of entries) out[e.bucket].push(e);
  return out;
}

export interface VillaSummary {
  villaId: string | null;
  villaName: string;
  overdue: number;
  d30: number;
  total: number;
}
export function summariseByVilla(entries: RadarEntry[]): VillaSummary[] {
  const m = new Map<string, VillaSummary>();
  for (const e of entries) {
    const k = e.villaId ?? "company";
    const s = m.get(k) ?? { villaId: e.villaId, villaName: e.villaName ?? "Company-wide", overdue: 0, d30: 0, total: 0 };
    s.total++;
    if (e.bucket === "overdue") s.overdue++;
    if (e.bucket === "d30") s.d30++;
    m.set(k, s);
  }
  return [...m.values()].sort((a, b) => b.overdue - a.overdue || b.d30 - a.d30 || a.villaName.localeCompare(b.villaName));
}

export const FIXED_ALERT_THRESHOLDS = [30, 7, 0] as const;

/** Alert thresholds for an item: its own lead time plus 30 / 7 / 0 days. Descending, unique. */
export function alertThresholds(leadDays: number): number[] {
  return [...new Set([Math.max(1, Math.trunc(leadDays)), ...FIXED_ALERT_THRESHOLDS])].sort((a, b) => b - a);
}

/**
 * The single threshold an item currently sits in: the smallest threshold that
 * is >= days remaining (overdue → 0). Null when it has not reached its lead
 * time yet or has no expiry. Skipped runs therefore send ONE alert (the most
 * urgent), never a burst of the missed ones.
 */
export function currentThreshold(days: number | null, leadDays: number): number | null {
  if (days === null) return null;
  if (days < 0) return 0;
  const hit = alertThresholds(leadDays).filter((t) => days <= t);
  return hit.length ? Math.min(...hit) : null;
}

export function alertText(e: Pick<RadarEntry, "title" | "villaName" | "days" | "expiry">): { title: string; body: string } {
  const where = e.villaName ? ` (${e.villaName})` : "";
  const d = e.days ?? 0;
  if (d < 0) return { title: `Expired: ${e.title}`, body: `${e.title}${where} expired ${Math.abs(d)} day${Math.abs(d) === 1 ? "" : "s"} ago (${e.expiry}).` };
  if (d === 0) return { title: `Expires today: ${e.title}`, body: `${e.title}${where} expires today (${e.expiry}).` };
  return { title: `Expires in ${d} day${d === 1 ? "" : "s"}: ${e.title}`, body: `${e.title}${where} expires on ${e.expiry}, ${d} day${d === 1 ? "" : "s"} from now.` };
}

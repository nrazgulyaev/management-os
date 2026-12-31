/** Rules of the booking site that need no database. */

export const SITE_LANGS = ["en", "ru", "id"] as const;
export type SiteLang = (typeof SITE_LANGS)[number];
export const asLang = (v: unknown): SiteLang | null => (SITE_LANGS.includes(v as SiteLang) ? (v as SiteLang) : null);

/** Words that are already pages under /book. */
const RESERVED_SLUGS = new Set(["hold", "offer", "villa", "api", "admin", "new", "sitemap", "robots"]);
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
export const slugProblem = (slug: string): string | null =>
  !SLUG_RE.test(slug)
    ? "Use 3 to 40 small Latin letters, digits or hyphens. It cannot start or end with a hyphen."
    : RESERVED_SLUGS.has(slug)
      ? "That address is taken by the system. Choose another."
      : null;

export const MAX_NIGHTS = 60;
export const MAX_AHEAD_DAYS = 540;
const DAY = 86_400_000;

export const isIsoDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
export const nightsBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

export type StayProblem = "order" | "past" | "too_long" | "too_far";
export function stayProblem(checkIn: string, checkOut: string, today: string): StayProblem | null {
  if (!isIsoDate(checkIn) || !isIsoDate(checkOut) || checkOut <= checkIn) return "order";
  if (checkIn < today) return "past";
  if (nightsBetween(checkIn, checkOut) > MAX_NIGHTS) return "too_long";
  if (nightsBetween(today, checkIn) > MAX_AHEAD_DAYS) return "too_far";
  return null;
}

/** "1,500.50" or "1500" → 150050n. Exact; null for anything else or zero. */
export function parseAmount(input: string): bigint | null {
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(input.replace(/[\s,]/g, ""));
  if (!m) return null;
  const minor = BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
  return minor > 0n ? minor : null;
}

export interface CouponRules {
  active: boolean;
  kind: string;
  percent: number | null;
  amountMinor: bigint | null;
  currency: string | null;
  validFrom: string | null;
  validUntil: string | null;
  stayFrom: string | null;
  stayTo: string | null;
  minNights: number;
  villaIds: string[];
  maxUses: number | null;
}

export type CouponProblem = "unknown" | "not_valid_now" | "stay_dates" | "min_nights" | "villa" | "currency" | "too_large" | "used_up";

/** The discount on a stay, or why the code does not apply. The guest never pays zero or less. */
export function couponDiscount(
  c: CouponRules,
  stay: { today: string; checkIn: string; checkOut: string; villaId: string; currency: string; totalMinor: bigint; uses: number },
): { discountMinor: bigint } | { problem: CouponProblem } {
  // A switched-off code answers like one that never existed.
  if (!c.active) return { problem: "unknown" };
  if ((c.validFrom && stay.today < c.validFrom) || (c.validUntil && stay.today > c.validUntil)) return { problem: "not_valid_now" };
  const lastNight = new Date(Date.parse(stay.checkOut) - DAY).toISOString().slice(0, 10);
  if ((c.stayFrom && stay.checkIn < c.stayFrom) || (c.stayTo && lastNight > c.stayTo)) return { problem: "stay_dates" };
  if (nightsBetween(stay.checkIn, stay.checkOut) < c.minNights) return { problem: "min_nights" };
  if (c.villaIds.length > 0 && !c.villaIds.includes(stay.villaId)) return { problem: "villa" };
  if (c.maxUses !== null && stay.uses >= c.maxUses) return { problem: "used_up" };
  let discount: bigint;
  if (c.kind === "percent") {
    discount = (stay.totalMinor * BigInt(c.percent ?? 0)) / 100n;
  } else {
    if (c.currency !== stay.currency) return { problem: "currency" };
    discount = c.amountMinor ?? 0n;
  }
  if (discount <= 0n || discount >= stay.totalMinor) return { problem: "too_large" };
  return { discountMinor: discount };
}

/** The offer link works to the end of its last day in Bali (UTC+8). */
export const offerEndsAt = (expiresOn: string) => new Date(Date.parse(`${expiresOn}T00:00:00+08:00`) + DAY);

const LOCALE: Record<SiteLang, string> = { en: "en-GB", ru: "ru-RU", id: "id-ID" };

/** Minor units to text without floats: "IDR 1,500,000", "USD 120.50". */
export function formatMoney(minor: bigint | string, currency: string, lang: SiteLang = "en"): string {
  const n = BigInt(minor);
  const abs = n < 0n ? -n : n;
  const whole = new Intl.NumberFormat(LOCALE[lang]).format(abs / 100n);
  const cents = abs % 100n;
  const sep = lang === "en" ? "." : ",";
  return `${n < 0n ? "−" : ""}${currency} ${whole}${cents === 0n ? "" : `${sep}${String(cents).padStart(2, "0")}`}`;
}

/** For calendar cells, where only a short figure fits. Display only. */
export const shortAmount = (minor: bigint, lang: SiteLang) =>
  new Intl.NumberFormat(LOCALE[lang], { notation: "compact", maximumFractionDigits: 1 }).format(minor / 100n);

export const formatDay = (iso: string, lang: SiteLang) =>
  new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export const formatMonth = (month: string, lang: SiteLang) =>
  new Intl.DateTimeFormat(LOCALE[lang], { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
/** Monday first. */
export const weekdayNames = (lang: SiteLang) =>
  Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(LOCALE[lang], { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 1 + i))));
/** A moment as Bali reads it, where the guest is going. */
export const formatMoment = (at: Date | string, lang: SiteLang) =>
  `${new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" }).format(new Date(at))} (Bali)`;

/** Price lines of a held stay, from the hold's snapshot. */
export function priceParts(snapshot: unknown, totalMinor: bigint): { listMinor: bigint; discountMinor: bigint; couponCode: string | null; offer: boolean } {
  const s = (snapshot ?? {}) as Record<string, unknown>;
  const discountMinor = typeof s.discountMinor === "string" ? BigInt(s.discountMinor) : 0n;
  return { listMinor: totalMinor + discountMinor, discountMinor, couponCode: typeof s.couponCode === "string" ? s.couponCode : null, offer: s.offer === true };
}

export interface StayTerms {
  /** free: until a date. over: that date has passed. none: not refundable. Null = the company has not said. */
  refund: "free" | "over" | "none" | null;
  /** The last day, in Bali, to cancel without paying. */
  freeCancelUntil: string | null;
  balanceDueOn: string | null;
}

const daysBefore = (iso: string, days: number) => new Date(Date.parse(iso) - days * DAY).toISOString().slice(0, 10);

/** The company's rules in days, as dates of one stay. */
export function stayTerms(
  rules: { cancellationPolicy: string | null; freeCancelDays: number | null; balanceDueDays: number | null },
  checkIn: string,
  today: string,
): StayTerms {
  const due = rules.balanceDueDays === null ? null : daysBefore(checkIn, rules.balanceDueDays);
  const balanceDueOn = due && due < today ? today : due;
  if (rules.cancellationPolicy === "non_refundable") return { refund: "none", freeCancelUntil: null, balanceDueOn };
  if (rules.freeCancelDays === null) return { refund: null, freeCancelUntil: null, balanceDueOn };
  const until = daysBefore(checkIn, rules.freeCancelDays);
  return until < today ? { refund: "over", freeCancelUntil: null, balanceDueOn } : { refund: "free", freeCancelUntil: until, balanceDueOn };
}

/** The terms a held stay was offered with. A later change of the rules does not touch them. */
export function heldTerms(snapshot: unknown): StayTerms | null {
  const t = ((snapshot ?? {}) as { terms?: Partial<StayTerms> }).terms;
  if (!t) return null;
  const day = (v: unknown) => (isIsoDate(v) ? v : null);
  const until = day(t.freeCancelUntil);
  const refund = t.refund === "free" ? (until ? "free" : null) : t.refund === "over" || t.refund === "none" ? t.refund : null;
  return { refund, freeCancelUntil: until, balanceDueOn: day(t.balanceDueOn) };
}

/** Photos in our own storage, which our image service can resize. */
export const OUR_PHOTO = /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\//;

// ── the widget on a company's own website (public/book/widget.js) ────────────

/** The booking pages' own accent, for companies that set no colour. */
export const DEFAULT_WIDGET_COLOR = "#b04a30";

export const widgetConfig = (site: { slug: string; title: string; defaultLanguage: string }, accent: string | null, today: string) => ({
  slug: site.slug,
  title: site.title,
  language: asLang(site.defaultLanguage) ?? "en",
  color: accent ?? DEFAULT_WIDGET_COLOR,
  today,
  lastDay: new Date(Date.parse(today) + MAX_AHEAD_DAYS * DAY).toISOString().slice(0, 10),
  maxNights: MAX_NIGHTS,
});

export interface WidgetOptions {
  view: "bar" | "button";
  villaId: string | null;
  /** Null = the language of the page the widget stands on. */
  lang: SiteLang | null;
  color: string | null;
}

/** The lines a company pastes into its website. Every value is checked, so nothing can close the tag. */
export function widgetCode(origin: string, slug: string, o: WidgetOptions): string {
  const attrs = [
    `data-arconique-booking="${SLUG_RE.test(slug) ? slug : ""}"`,
    o.view === "button" && 'data-view="button"',
    o.villaId && /^[0-9a-f-]{36}$/i.test(o.villaId) && `data-villa="${o.villaId}"`,
    o.lang && `data-lang="${o.lang}"`,
    o.color && /^#[0-9a-f]{6}$/i.test(o.color) && `data-color="${o.color}"`,
  ].filter(Boolean);
  return `<div ${attrs.join(" ")}></div>\n<script async src="${origin}/book/widget.js"></script>`;
}

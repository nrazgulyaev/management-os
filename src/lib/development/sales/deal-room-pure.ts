/**
 * Deal Room — pure logic (no DB). One checklist per sale (contract group):
 *   reservation → sale agreement (PPJB / leasehold) → instalments →
 *   notarial deed (AJB) → handover.
 *
 * Items are either AUTO (derived live from reservations, contract parts,
 * milestones, AJB completion, management handover — never hand-ticked) or
 * MANUAL (template items a seller ticks, with optional due dates) or CUSTOM.
 *
 * Key-date countdowns are in Indonesian business days: Mon–Fri minus the
 * national holidays + cuti bersama below, minus the org's own closed days.
 */

// ---------------------------------------------------------------------------
// Indonesian national holidays + cuti bersama
// ---------------------------------------------------------------------------
// 2026: SKB Menag/Menaker/MenPAN-RB No. 1497, 2, 5 Tahun 2025 (19 Sep 2025).
// 2027: SKB No. 1205, 3, 2 Tahun 2026 (15 Sep 2026), per setneg.go.id.
// Dates that fall on a weekend are omitted (no effect on business days).
// Extend this list when the next SKB is published (normally each September).
export const ID_HOLIDAYS: Readonly<Record<string, string>> = {
  // 2026 — libur nasional
  "2026-01-01": "New Year's Day",
  "2026-01-16": "Isra Mi'raj",
  "2026-02-17": "Chinese New Year",
  "2026-03-19": "Nyepi",
  "2026-04-03": "Good Friday",
  "2026-05-01": "Labour Day",
  "2026-05-14": "Ascension of Jesus",
  "2026-05-27": "Eid al-Adha",
  "2026-06-01": "Pancasila Day",
  "2026-06-16": "Islamic New Year",
  "2026-08-17": "Independence Day",
  "2026-08-25": "Prophet's Birthday",
  "2026-12-25": "Christmas Day",
  // 2026 — cuti bersama
  "2026-02-16": "Chinese New Year (collective leave)",
  "2026-03-18": "Nyepi (collective leave)",
  "2026-03-20": "Eid al-Fitr (collective leave)",
  "2026-03-23": "Eid al-Fitr (collective leave)",
  "2026-03-24": "Eid al-Fitr (collective leave)",
  "2026-05-15": "Ascension (collective leave)",
  "2026-05-28": "Eid al-Adha (collective leave)",
  "2026-12-24": "Christmas (collective leave)",
  // 2027 — libur nasional
  "2027-01-01": "New Year's Day",
  "2027-01-05": "Isra Mi'raj",
  "2027-03-08": "Nyepi",
  "2027-03-10": "Eid al-Fitr",
  "2027-03-11": "Eid al-Fitr",
  "2027-03-26": "Good Friday",
  "2027-05-06": "Ascension of Jesus",
  "2027-05-17": "Eid al-Adha",
  "2027-05-20": "Vesak",
  "2027-06-01": "Pancasila Day",
  "2027-08-17": "Independence Day",
  // 2027 — cuti bersama
  "2027-02-05": "Chinese New Year (collective leave)",
  "2027-03-09": "Eid al-Fitr (collective leave)",
  "2027-03-12": "Eid al-Fitr (collective leave)",
  "2027-03-15": "Eid al-Fitr (collective leave)",
  "2027-03-25": "Good Friday (collective leave)",
  "2027-05-18": "Eid al-Adha (collective leave)",
  "2027-05-19": "Vesak (collective leave)",
  "2027-12-24": "Christmas (collective leave)",
};
/** Last date the built-in calendar covers; later countdowns count weekends only. */
export const HOLIDAY_CALENDAR_END = "2027-12-31";

const DAY_MS = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function toUtc(d: string): number {
  return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
}
function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Today's calendar date in Bali (WITA, UTC+8). */
export function baliToday(now: Date = new Date()): string {
  return fromUtc(now.getTime() + 8 * 3_600_000).slice(0, 10);
}

export function isBusinessDay(d: string, closed: ReadonlySet<string> = new Set()): boolean {
  const dow = new Date(toUtc(d)).getUTCDay();
  return dow !== 0 && dow !== 6 && !(d in ID_HOLIDAYS) && !closed.has(d);
}

/**
 * Signed business-day distance from `from` to `to`: business days in
 * (from, to] when to > from, the negative count of business days in
 * (to, from] when overdue, 0 on the same day.
 */
export function businessDaysBetween(from: string, to: string, closed: ReadonlySet<string> = new Set()): number {
  if (!ISO.test(from) || !ISO.test(to) || from === to) return 0;
  const sign = to > from ? 1 : -1;
  const [a, b] = sign > 0 ? [toUtc(from), toUtc(to)] : [toUtc(to), toUtc(from)];
  let n = 0;
  for (let t = a + DAY_MS; t <= b; t += DAY_MS) if (isBusinessDay(fromUtc(t), closed)) n++;
  return sign * n;
}

/** The date `n` (>0) business days after `from`. */
export function addBusinessDays(from: string, n: number, closed: ReadonlySet<string> = new Set()): string {
  let t = toUtc(from);
  let left = Math.max(0, Math.floor(n));
  while (left > 0) {
    t += DAY_MS;
    if (isBusinessDay(fromUtc(t), closed)) left--;
  }
  return fromUtc(t);
}

// ---------------------------------------------------------------------------
// Stages + checklist template
// ---------------------------------------------------------------------------
export const DEAL_STAGES = ["reservation", "agreement", "payments", "deed", "handover"] as const;
export type DealStage = (typeof DEAL_STAGES)[number];

export const DEAL_STAGE_LABEL: Record<DealStage, string> = {
  reservation: "Reservation",
  agreement: "Sale agreement (PPJB)",
  payments: "Instalments",
  deed: "Notarial deed (AJB)",
  handover: "Handover",
};

export interface TemplateItem {
  key: string;
  stage: DealStage;
  label: string;
  /** Hard gate: cannot be ticked until this stage is complete. */
  requiresStage?: DealStage;
}

export const DEAL_TEMPLATE: readonly TemplateItem[] = [
  { key: "res_id_copy", stage: "reservation", label: "Buyer passport / ID copy received" },
  { key: "res_form", stage: "reservation", label: "Reservation form signed by buyer" },
  { key: "agr_draft_sent", stage: "agreement", label: "Draft agreement sent to buyer" },
  { key: "agr_review", stage: "agreement", label: "Buyer / lawyer comments closed" },
  { key: "agr_originals", stage: "agreement", label: "Signed originals filed", requiresStage: "agreement" },
  { key: "deed_notary", stage: "deed", label: "Notary (PPAT) appointed" },
  { key: "deed_title_check", stage: "deed", label: "Title & tax documents checked by notary" },
  { key: "deed_draft", stage: "deed", label: "Deed draft approved by buyer" },
  { key: "deed_booked", stage: "deed", label: "Deed signing appointment booked" },
  { key: "ho_snag", stage: "handover", label: "Snag list closed with buyer" },
  { key: "ho_keys", stage: "handover", label: "Keys, manuals & warranties handed over", requiresStage: "deed" },
  { key: "ho_utilities", stage: "handover", label: "Utilities & accounts transferred", requiresStage: "deed" },
];
export const TEMPLATE_BY_KEY: ReadonlyMap<string, TemplateItem> = new Map(DEAL_TEMPLATE.map((t) => [t.key, t]));
export const isCustomKey = (k: string) => k.startsWith("custom:");

// ---------------------------------------------------------------------------
// Build the room
// ---------------------------------------------------------------------------
export interface DealFacts {
  groupStatus: string;
  completedAt: string | null;
  reservation: { status: string; paidAt: string | null; expiresAt: string | null } | null;
  /** Non-cancelled contract parts. */
  parts: Array<{ status: string }>;
  milestones: Array<{
    id: string;
    sequence: number;
    name: string;
    amountUsdMinor: number;
    dueDate: string | null;
    status: string;
    paidAt: string | null;
  }>;
  /** Latest management handover for the unit, if any. */
  handoverStatus: string | null;
  manual: Array<{
    itemKey: string;
    stage: string;
    label: string | null;
    dueDate: string | null;
    note: string | null;
    doneAt: string | null;
    removedAt?: string | null;
  }>;
}

export interface DealItem {
  key: string;
  label: string;
  kind: "auto" | "manual" | "custom";
  done: boolean;
  doneAt: string | null;
  dueDate: string | null;
  /** Business days until due (negative = overdue); null without a date or when done. */
  bizDaysLeft: number | null;
  overdue: boolean;
  note: string | null;
  /** Why it can't be ticked yet (hard gate), if so. */
  lockedReason: string | null;
  optional?: boolean;
}

export interface DealStageView {
  key: DealStage;
  label: string;
  status: "done" | "active" | "waiting" | "not_applicable";
  waitingOn: string | null;
  items: DealItem[];
  done: number;
  total: number;
  /** Template items marked "not needed" for this deal (restorable). */
  hidden: Array<{ key: string; label: string }>;
}

export interface KeyDate {
  label: string;
  stage: DealStage;
  date: string;
  bizDaysLeft: number;
  overdue: boolean;
}

export interface DealRoom {
  stages: DealStageView[];
  current: DealStage | "closed";
  done: number;
  total: number;
  keyDates: KeyDate[];
  overdueCount: number;
  cancelled: boolean;
  calendarApproximate: boolean;
}

const COLLECTIBLE = (s: string) => s !== "waived" && s !== "cancelled";
const dateOnly = (v: string | null) => (v ? v.slice(0, 10) : null);

export function buildDealRoom(f: DealFacts, today: string, closed: ReadonlySet<string> = new Set()): DealRoom {
  const manualByKey = new Map(f.manual.map((m) => [m.itemKey, m]));
  const timing = (due: string | null, done: boolean) => {
    if (!due || done) return { bizDaysLeft: null, overdue: false };
    const left = businessDaysBetween(today, due, closed);
    return { bizDaysLeft: left, overdue: due < today };
  };
  const auto = (key: string, label: string, done: boolean, doneAt: string | null, due: string | null = null, optional = false): DealItem => ({
    key, label, kind: "auto", done, doneAt, dueDate: due, ...timing(due, done), note: null, lockedReason: null, optional,
  });

  const byStage: Record<DealStage, DealItem[]> = { reservation: [], agreement: [], payments: [], deed: [], handover: [] };

  // --- auto facts ---
  const r = f.reservation;
  if (r) {
    const paid = !!r.paidAt || r.status === "active" || r.status === "converted_to_contract";
    byStage.reservation.push(
      auto("auto:res_paid", "Reservation fee received", paid, r.paidAt,
        !paid && r.status === "pending_payment" ? dateOnly(r.expiresAt) : null),
    );
  }
  const partsSigned = f.parts.length > 0 && f.parts.every((p) => p.status === "signed");
  byStage.agreement.push(
    auto("auto:parts_signed", `All contract parts signed (${f.parts.filter((p) => p.status === "signed").length}/${f.parts.length})`, partsSigned, null),
  );
  const collectible = f.milestones.filter((m) => COLLECTIBLE(m.status)).sort((a, b) => a.sequence - b.sequence);
  for (const m of collectible) {
    const paid = m.status === "paid";
    byStage.payments.push(auto(`auto:ms:${m.id}`, m.name, paid, m.paidAt, dateOnly(m.dueDate)));
  }
  const deedDone = f.groupStatus === "completed" || !!f.completedAt;
  byStage.deed.push(auto("auto:deed_done", "Deed signed — sale completed (AJB)", deedDone, f.completedAt));
  byStage.handover.push(
    auto("auto:mgmt_handover", "Villa handed to management (optional)", f.handoverStatus === "accepted", null, null, true),
  );

  // --- manual template + custom ---
  const stageDoneSoFar = (s: DealStage) => {
    const items = byStage[s];
    return items.filter((i) => !i.optional).every((i) => i.done);
  };
  const hidden: Record<DealStage, Array<{ key: string; label: string }>> = { reservation: [], agreement: [], payments: [], deed: [], handover: [] };
  for (const t of DEAL_TEMPLATE) {
    const m = manualByKey.get(t.key);
    if (m?.removedAt) {
      hidden[t.stage].push({ key: t.key, label: t.label });
      continue;
    }
    const done = !!m?.doneAt;
    const due = m?.dueDate ?? null;
    byStage[t.stage].push({
      key: t.key, label: t.label, kind: "manual", done, doneAt: m?.doneAt ?? null, dueDate: due,
      ...timing(due, done), note: m?.note ?? null, lockedReason: null,
    });
  }
  for (const m of f.manual) {
    if (!isCustomKey(m.itemKey) || m.removedAt || !(DEAL_STAGES as readonly string[]).includes(m.stage)) continue;
    const done = !!m.doneAt;
    byStage[m.stage as DealStage].push({
      key: m.itemKey, label: m.label ?? "Custom item", kind: "custom", done, doneAt: m.doneAt, dueDate: m.dueDate,
      ...timing(m.dueDate, done), note: m.note, lockedReason: null,
    });
  }

  // Hard gates: computed against the AUTO facts of the gating stage.
  const autoDone = (s: DealStage) => byStage[s].filter((i) => i.kind === "auto" && !i.optional).every((i) => i.done);
  for (const s of DEAL_STAGES) {
    for (const it of byStage[s]) {
      const req = TEMPLATE_BY_KEY.get(it.key)?.requiresStage;
      if (req && !it.done && !autoDone(req)) {
        it.lockedReason = req === "deed"
          ? "Locked until the deed (AJB) is completed"
          : `Locked until ${DEAL_STAGE_LABEL[req].toLowerCase()} is done`;
      }
    }
  }

  // Stage status: sequential gates (soft — items can be prepared early).
  const stages: DealStageView[] = [];
  let firstOpen: DealStage | null = null;
  for (const s of DEAL_STAGES) {
    const items = byStage[s];
    const counted = items.filter((i) => !i.optional);
    const done = counted.filter((i) => i.done).length;
    const complete = stageDoneSoFar(s);
    const notApplicable = s === "payments" && counted.length === 0;
    let status: DealStageView["status"];
    let waitingOn: string | null = null;
    if (notApplicable) status = "not_applicable";
    else if (complete) status = "done";
    else if (firstOpen === null) status = "active";
    else {
      status = "waiting";
      waitingOn = DEAL_STAGE_LABEL[firstOpen];
    }
    if (!complete && !notApplicable && firstOpen === null) firstOpen = s;
    stages.push({ key: s, label: DEAL_STAGE_LABEL[s], status, waitingOn, items, done, total: counted.length, hidden: hidden[s] });
  }

  const all = stages.flatMap((s) => s.items.filter((i) => !i.optional));
  const keyDates: KeyDate[] = stages
    .flatMap((s) => s.items.filter((i) => !i.done && i.dueDate).map((i) => ({
      label: i.label, stage: s.key, date: i.dueDate!, bizDaysLeft: i.bizDaysLeft ?? 0, overdue: i.overdue,
    })))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    stages,
    current: firstOpen ?? "closed",
    done: all.filter((i) => i.done).length,
    total: all.length,
    keyDates,
    overdueCount: keyDates.filter((k) => k.overdue).length,
    cancelled: f.groupStatus === "cancelled",
    calendarApproximate: keyDates.some((k) => k.date > HOLIDAY_CALENDAR_END),
  };
}

/** "in 3 business days" / "due today" / "2 business days overdue". */
export function describeCountdown(date: string, today: string, bizDaysLeft: number): string {
  const plural = (n: number) => `${n} business day${n === 1 ? "" : "s"}`;
  if (date < today) {
    const n = Math.abs(bizDaysLeft);
    return n === 0 ? "overdue" : `${plural(n)} overdue`;
  }
  if (date === today) return "due today";
  if (bizDaysLeft <= 0) return "due before the next business day";
  return `in ${plural(bizDaysLeft)}`;
}

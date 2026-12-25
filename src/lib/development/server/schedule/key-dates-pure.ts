/** The dates drawn as diamonds above the building schedule. Pure. */

export type KeyDateKind = "payment" | "approval" | "handover";

export interface KeyDate {
  kind: KeyDateKind;
  /** YYYY-MM-DD */
  date: string;
  label: string;
  done: boolean;
}

interface Dated {
  label: string;
  target: string | null;
  actual: string | null;
}

export const KEY_DATE_ROWS: Array<{ kind: KeyDateKind; title: string }> = [
  { kind: "payment", title: "Buyer payments" },
  { kind: "approval", title: "Approvals" },
  { kind: "handover", title: "Handover" },
];

export function buildKeyDates(src: {
  payments: Array<{ date: string | null; status: string }>;
  permits: Dated[];
  milestones: Array<Dated & { kind: string }>;
  handover: string | null;
}): KeyDate[] {
  // Many buyers pay on one day: one diamond with a count.
  const days = new Map<string, { all: number; paid: number }>();
  for (const p of src.payments) {
    if (!p.date) continue;
    const day = days.get(p.date) ?? { all: 0, paid: 0 };
    day.all++;
    if (p.status === "paid") day.paid++;
    days.set(p.date, day);
  }
  const out: KeyDate[] = [...days].map(([date, d]) => ({
    kind: "payment",
    date,
    label: `${d.all} ${d.all === 1 ? "payment" : "payments"}${d.paid > 0 && d.paid < d.all ? `, ${d.paid} paid` : ""}`,
    done: d.paid === d.all,
  }));
  const add = (kind: KeyDateKind, m: Dated) => {
    const date = m.actual ?? m.target;
    if (date) out.push({ kind, date, label: m.label, done: m.actual !== null });
  };
  for (const p of src.permits) add("approval", p);
  for (const m of src.milestones) add(m.kind === "permit" ? "approval" : "handover", m);
  // The project's own handover date stands in when no handover milestone is set.
  if (!out.some((d) => d.kind === "handover")) add("handover", { label: "Planned handover", target: src.handover, actual: null });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

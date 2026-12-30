import type { Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";

/** How operations records read on screen: plain words instead of codes. */

export interface Said {
  label: string;
  tone: Tone;
}

const said =
  (map: Record<string, Said>) =>
  (code: string): Said =>
    map[code] ?? { label: String(humanize(code)), tone: "quiet" };

export const damageSaid = said({
  open: { label: "New", tone: "danger" },
  under_review: { label: "Checking", tone: "warn" },
  approved: { label: "Charge agreed", tone: "warn" },
  repaired: { label: "Repaired", tone: "ok" },
  charged: { label: "Charged", tone: "ok" },
  waived: { label: "No charge", tone: "quiet" },
  closed: { label: "Closed", tone: "quiet" },
  archived: { label: "Archived", tone: "quiet" },
});

export const requestSaid = said({
  new: { label: "New", tone: "danger" },
  accepted: { label: "Accepted", tone: "warn" },
  scheduled: { label: "Planned", tone: "warn" },
  in_progress: { label: "In work", tone: "ok" },
  completed: { label: "Done", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
});

export const taskSaid = said({
  open: { label: "Not started", tone: "warn" },
  scheduled: { label: "Planned", tone: "warn" },
  in_progress: { label: "In work", tone: "ok" },
  blocked: { label: "Stuck", tone: "danger" },
  needs_review: { label: "Waiting for a check", tone: "danger" },
  completed: { label: "Done, not checked", tone: "warn" },
  approved: { label: "Checked", tone: "ok" },
  cancelled: { label: "Cancelled", tone: "quiet" },
});

const SEVERITY: Record<string, string> = { p0: "Dangerous", p1: "Serious", p2: "Medium", p3: "Small" };
export const severitySaid = (code: string) => SEVERITY[code] ?? String(humanize(code));

const PRIORITY: Record<string, string> = { low: "Can wait", normal: "Normal", high: "Important", urgent: "Urgent" };
export const prioritySaid = (code: string) => PRIORITY[code] ?? severitySaid(code);

const EVERY: Record<string, string> = {
  daily: "Every day",
  twice_weekly: "Twice a week",
  weekly: "Every week",
  biweekly: "Every two weeks",
  monthly: "Every month",
  quarterly: "Every three months",
  semiannual: "Every half a year",
  semi_annual: "Every half a year",
  annual: "Every year",
  yearly: "Every year",
};
export const everySaid = (frequency: string, days: number | null) =>
  EVERY[frequency] ?? (days ? `Every ${days} ${days === 1 ? "day" : "days"}` : String(humanize(frequency)));

const PAYS = { owner: "the owner pays", guest: "the guest pays", both: "the owner and the guest pay", none: "we pay" };
export const paysSaid = (d: { ownerChargeable: boolean; guestChargeable: boolean }) =>
  PAYS[d.ownerChargeable ? (d.guestChargeable ? "both" : "owner") : d.guestChargeable ? "guest" : "none"];

import type { Tone } from "@/components/dashboard/work-page";
import type { OwnerStayPolicyRow, OwnerStayRequestRow } from "@/features/owner-stays/services";
import { isUnlimited } from "@/features/owner-stays/policy";
import { formatMoneyMinor } from "@/lib/money";

/** Words for owners' own stays. Shared by the pages and the forms. */
export const WAITING = ["requested", "availability_check", "pending_admin_approval", "requires_relocation"];

type Stay = Pick<OwnerStayRequestRow, "status" | "requestedStart" | "requestedEnd">;

export function stateOf(r: Stay, today: string): { words: string; tone: Tone } {
  switch (r.status) {
    case "requires_relocation":
      return { words: "A guest is booked", tone: "danger" };
    case "approved":
      if (r.requestedEnd <= today) return { words: "Has left", tone: "warn" };
      return r.requestedStart <= today ? { words: "Staying now", tone: "ok" } : { words: "Agreed", tone: "ok" };
    case "completed":
      return { words: "Finished", tone: "quiet" };
    case "rejected":
      return { words: "Declined", tone: "quiet" };
    case "cancelled":
      return { words: "Cancelled", tone: "quiet" };
    default:
      return { words: "Waits for your answer", tone: "warn" };
  }
}

export const IN_FINANCE: Record<string, { words: string; tone: Tone }> = {
  pending: { words: "Not in finance yet", tone: "warn" },
  bridged: { words: "In finance", tone: "ok" },
  skipped_no_charge: { words: "Nothing to pay", tone: "quiet" },
  not_applicable: { words: "Nothing to pay", tone: "quiet" },
  skipped_locked_period: { words: "The month is closed", tone: "danger" },
  failed: { words: "Did not work", tone: "danger" },
  reversed: { words: "Taken back", tone: "quiet" },
};

/** A stay with no price never goes to finance, whatever the record says. */
export const financeState = (r: Pick<OwnerStayRequestRow, "financeBridgeStatus" | "estimatedTotalOwnerChargeMinor">) =>
  (r.financeBridgeStatus === "pending" && r.estimatedTotalOwnerChargeMinor === 0 ? IN_FINANCE.skipped_no_charge : IN_FINANCE[r.financeBridgeStatus]) ?? IN_FINANCE.pending!;

export const nightsWord = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;
export const peopleWord = (n: number | null) => (n ? `${n} ${n === 1 ? "person" : "people"}` : null);

/** "5 free, 2 paid" */
export function nightsSplit(free: number, paid: number) {
  if (paid === 0) return free === 1 ? "Free night" : "All nights free";
  return free === 0 ? "No free nights" : `${free} free, ${paid} paid`;
}

type Rule = Pick<OwnerStayPolicyRow, "freeNightsPerYear" | "freeNightsApplyToPeak" | "allowDisplacingGuestBookings" | "relocationAllowed" | "requiresApproval" | "operationalCostModel" | "fixedOperationalCostMinor" | "compensationModel" | "compensationPercent" | "fixedCompensationMinor" | "currency" | "blackoutDates" | "peakSeasonRules">;

const sizeOf = (v: unknown) => (Array.isArray(v) ? v.length : 0);

/** A rule as a person would say it. */
export function ruleWords(p: Rule): string[] {
  const money = (minor: number | null) => formatMoneyMinor(minor ?? 0, p.currency ?? "USD").replace(/\.00$/, "");
  const high = sizeOf((p.peakSeasonRules as { ranges?: unknown } | null)?.ranges) > 0;
  const percent = Number(p.compensationPercent ?? 0);
  const paid =
    p.compensationModel === "none" ? "Nights over that cost nothing"
    : p.compensationModel === "fixed_per_night" ? `Each night over that costs ${money(p.fixedCompensationMinor)}`
    : percent > 0 ? `Each night over that costs ${percent}% of its usual price`
    : "No price is set for nights over that";
  const costs = {
    none: "Nothing extra for cleaning and utilities: they are in the Service Charge",
    actual_costs: "Cleaning and utilities are charged by the real cost after the stay",
    fixed_per_stay: `Cleaning and utilities cost ${money(p.fixedOperationalCostMinor)} for a stay`,
    fixed_per_night: `Cleaning and utilities cost ${money(p.fixedOperationalCostMinor)} for a night`,
  }[p.operationalCostModel];
  const guests = [
    p.allowDisplacingGuestBookings && p.relocationAllowed ? "The owner can ask for nights when a guest is booked, and we move the guest" : "The owner can ask only for nights without a guest",
    ...(sizeOf(p.blackoutDates) > 0 ? ["Some dates are closed for owners"] : []),
  ];
  if (isUnlimited(p.freeNightsPerYear)) {
    return ["As many nights as the owner likes, for free", "The Service Charge is always paid, also for the days of the stay", ...(p.operationalCostModel !== "none" && costs ? [costs] : []), ...guests];
  }
  return [
    `${nightsWord(p.freeNightsPerYear)} a year for free${high ? (p.freeNightsApplyToPeak ? ", also in high season" : ", not in high season") : ""}`,
    paid,
    ...(costs ? [costs] : []),
    ...guests,
  ];
}

import type { Tone } from "@/components/dashboard/work-page";
import { stayDay } from "@/lib/stay-dates";

/** Plain words for meters, bills and accounts. */
export const KINDS: Record<string, { name: string; unit: string | null }> = {
  electricity: { name: "Electricity", unit: "kWh" },
  water: { name: "Water", unit: "m³" },
  gas: { name: "Gas", unit: "m³" },
  internet: { name: "Internet", unit: null },
  waste: { name: "Waste", unit: null },
  security: { name: "Security", unit: null },
  other: { name: "Other", unit: null },
};
export const KIND_KEYS = Object.keys(KINDS);
export const kindName = (type: string | null | undefined) => (type && KINDS[type]?.name) || "Other";
export const kindUnit = (type: string | null | undefined) => (type && KINDS[type]?.unit) || "units";

/** An account with a meter that somebody has to read. Internet and the like only have bills. */
export const hasMeter = (a: { utilityType: string; tokenMeter: boolean }) => a.tokenMeter || Boolean(KINDS[a.utilityType]?.unit);

export type Bearer = "owner" | "shared" | "company";
/**
 * Who carries a paid bill. Common areas of a complex are the owners' cost: the service
 * charge takes them. Our office is our own cost, unless its meter is in that charge too.
 */
export function billBearer(a: { villaId: string | null; projectId: string | null; serves: "common" | "office" }, officeInCharge: boolean): Bearer {
  if (a.villaId) return "owner";
  if (!a.projectId) return "company";
  return a.serves === "common" || officeInCharge ? "shared" : "company";
}
/** The kind of expense a bill becomes. The service charge matches meters and bills by it. */
export const expenseTypeOf = (utilityType: string) => (["electricity", "water", "gas", "internet", "security"].includes(utilityType) ? utilityType : "utilities");

export const amountSaid = (value: number, type: string | null | undefined) => `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${kindUnit(type)}`;

export function billSaid(bill: { status: string; dueDate: string }, today: string): { label: string; tone: Tone } {
  if (bill.status === "paid") return { label: "Paid", tone: "ok" };
  if (bill.status === "cancelled") return { label: "Cancelled", tone: "quiet" };
  if (bill.status === "overdue" || bill.dueDate < today) return { label: "Late", tone: "danger" };
  if (bill.dueDate === today) return { label: "Pay today", tone: "warn" };
  return { label: "To pay", tone: "warn" };
}
export const isOpenBill = (bill: { status: string }) => bill.status === "open" || bill.status === "overdue";

export const RISKS: Record<string, { label: string; tone: Tone; why: string }> = {
  utility_critical_balance: { label: "Almost empty", tone: "danger", why: "Top it up today, before it runs out." },
  utility_low_balance: { label: "Running low", tone: "warn", why: "Top it up before guests notice." },
  no_recent_reading: { label: "Not read lately", tone: "warn", why: "Nobody has written down the meter for a month." },
};
export const UTILITY_RISKS = Object.keys(RISKS);

/** A jump in use is always up. */
export const usedMore = (jump: { pct: number }) => `Used ${Math.round(jump.pct * 100)}% more`;

export const readSaid = (at: string | null) => (at ? `Read ${stayDay(new Date(Date.parse(at) + 8 * 3_600_000).toISOString())}` : "Never read");

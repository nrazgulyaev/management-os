import type { StaffRow } from "./services";

/**
 * Who carries a person's pay. A Service Charge is stored as an item of that complex, with the
 * person on our own books: what no complex takes stays our cost, and nothing reaches an owner twice.
 */
export const PAYERS = ["service_charge", "management", "owner", "shared_pool"] as const;
export type Payer = (typeof PAYERS)[number];

/** The part of the pay the Service Charge of one complex takes. */
export interface Charge {
  projectId: string;
  percent: number;
}
export type NamedCharge = Charge & { name: string };

export const bearerOf = (payer: Payer) => (payer === "service_charge" ? "management" : payer);
export const payerOf = (costBearer: string, charges: Charge[]): Payer => (charges.length > 0 ? "service_charge" : (costBearer as Payer));
export const chargedPercent = (charges: Charge[]) => Math.round(charges.reduce((s, c) => s + c.percent, 0) * 1000) / 1000;

/** Null when the choice can be saved. */
export function payerProblem(payer: Payer, compMode: string, charges: Charge[]): string | null {
  if (payer !== "service_charge") return null;
  if (compMode === "per_service") return "Someone paid by job is not in the monthly payroll, so a Service Charge has nothing to take. Record each job as an expense of the complex.";
  if (charges.length === 0) return "Choose the complex whose Service Charge pays for this person.";
  if (charges.some((c) => !(c.percent > 0))) return "Enter what part of the pay each complex carries.";
  if (new Set(charges.map((c) => c.projectId)).size < charges.length) return "The same complex is chosen twice.";
  return chargedPercent(charges) > 100 ? `Together the complexes carry ${chargedPercent(charges)}%. It cannot be over 100%.` : null;
}

const BY: Record<string, string> = { owner: "The villa's owner", management: "Our company", shared_pool: "All owners of the complex" };
/** For the list of people. */
export function paidBy(costBearer: string, charges: NamedCharge[]): string {
  if (charges.length === 0) return BY[costBearer] ?? costBearer;
  const total = chargedPercent(charges);
  if (charges.length === 1 && total === 100) return `Service Charge of ${charges[0]!.name}`;
  return `Service Charge: ${charges.map((c) => `${c.name} ${c.percent}%`).join(", ")}${total < 100 ? `, our company ${Math.round((100 - total) * 1000) / 1000}%` : ""}`;
}

/** Each month's pay of one currency by who carries it. */
export function costByPayer(people: Pick<StaffRow, "id" | "costBearer" | "monthlyCostMinor">[], charges: Map<string, Charge[]>) {
  const sum = { serviceCharge: 0n, company: 0n, owners: 0n };
  for (const p of people) {
    const part = (p.monthlyCostMinor * BigInt(Math.round(chargedPercent(charges.get(p.id) ?? []) * 1000))) / 100_000n;
    sum.serviceCharge += part;
    sum[p.costBearer === "management" ? "company" : "owners"] += p.monthlyCostMinor - part;
  }
  return sum;
}

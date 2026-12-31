import "server-only";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { projects } from "@/lib/db/schema/projects";
import { staff } from "@/lib/db/schema/payroll";
import { serviceChargeItems, serviceChargeSettings } from "@/lib/db/schema/service-charge";
import type { Charge, NamedCharge } from "@/features/payroll/payer-pure";
import type { Split } from "./kinds";
import { itemsOf, type Reader } from "./queries";

/** People whose pay the Service Charge of a complex carries. The same rows whether set here or in the person's form. */

export const lockCharge = (tx: Reader, projectId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"service-charge:" + projectId}, 0))`);

/** Starts with what every complex has; air conditioners and mosquitoes wait for a decision. False when it was there already. */
export async function setUpCharge(tx: Reader, organizationId: string, projectId: string, by: string | null): Promise<boolean> {
  const [made] = await tx.insert(serviceChargeSettings).values({ projectId, organizationId, updatedBy: by }).onConflictDoNothing().returning({ id: serviceChargeSettings.projectId });
  if (!made) return false;
  const base = { organizationId, projectId, createdBy: by };
  await tx.insert(serviceChargeItems).values([
    { ...base, name: "Electricity of common areas", source: "meter", meterUtility: "electricity", meterServes: "common", sort: 20 },
    { ...base, name: "Water of common areas", source: "meter", meterUtility: "water", meterServes: "common", sort: 21 },
    { ...base, name: "Electricity of the office", source: "meter", meterUtility: "electricity", meterServes: "office", sort: 22 },
    { ...base, name: "Repairs of common areas", source: "costs", expenseTypes: ["repair", "maintenance", "renovation"], sort: 30 },
    { ...base, name: "Materials and supplies for common areas", source: "costs", sort: 31 },
    { ...base, name: "Air conditioner service", source: "per_ac", charge: "off", sort: 40 },
    { ...base, name: "Mosquito treatment", source: "per_villa", charge: "off", sort: 41 },
  ]);
  return true;
}

/** The owner reads this name, so it is the job and not the person. Two cleaners are "Cleaner" and "Cleaner 2". */
export function jobName(role: string, taken: Set<string>): string {
  const job = role.slice(0, 110);
  let name = job;
  for (let n = 2; taken.has(name); n++) name = `${job} ${n}`;
  taken.add(name);
  return name;
}

/** Puts one person into the charge of a complex and on our own books: the rest of the pay is ours. */
export async function addPerson(tx: Reader, organizationId: string, by: string | null, projectId: string, person: { id: string; role: string }, percent: number, split: Split, taken: Set<string>) {
  await tx
    .insert(serviceChargeItems)
    .values({ organizationId, projectId, name: jobName(person.role, taken), source: "staff", staffId: person.id, sharePercent: String(percent), split, sort: 10, createdBy: by })
    .onConflictDoNothing();
  await tx.update(staff).set({ costBearer: "management", updatedAt: new Date() }).where(and(eq(staff.id, person.id), eq(staff.organizationId, organizationId)));
}

export async function complexesInOrg(db: Reader, organizationId: string, charges: Charge[]): Promise<boolean> {
  if (charges.length === 0) return true;
  const ids = [...new Set(charges.map((c) => c.projectId))];
  return (await db.select({ id: projects.id }).from(projects).where(and(eq(projects.organizationId, organizationId), inArray(projects.id, ids)))).length === ids.length;
}

/** Makes the complexes that pay for a person exactly these (check them with `complexesInOrg` first). Issued bills stay as they are. */
export async function setPersonCharges(tx: Reader, organizationId: string, by: string | null, person: { id: string; role: string; oldRole?: string }, charges: Charge[]): Promise<void> {
  const wanted = new Map(charges.map((c) => [c.projectId, c.percent]));
  const mine = and(eq(serviceChargeItems.organizationId, organizationId), eq(serviceChargeItems.staffId, person.id), isNull(serviceChargeItems.archivedAt));
  const before = await tx.select().from(serviceChargeItems).where(mine);
  // Always in the same order, so two saves cannot wait for each other.
  for (const id of [...new Set([...wanted.keys(), ...before.map((i) => i.projectId)])].sort()) {
    await lockCharge(tx, id);
    const item = before.find((i) => i.projectId === id);
    const percent = wanted.get(id);
    const at = item && and(eq(serviceChargeItems.id, item.id), eq(serviceChargeItems.organizationId, organizationId));
    if (percent === undefined) {
      await tx.update(serviceChargeItems).set({ archivedAt: new Date() }).where(at);
      continue;
    }
    await setUpCharge(tx, organizationId, id, by);
    const taken = new Set((await itemsOf(tx, organizationId, id)).filter((i) => i.id !== item?.id).map((i) => i.name));
    if (!item) {
      await addPerson(tx, organizationId, by, id, person, percent, "area", taken);
      continue;
    }
    // A name changed by hand is kept; one that is just the old job follows the new job.
    const follows = person.oldRole && person.oldRole !== person.role && item.name.replace(/ \d+$/, "") === person.oldRole.slice(0, 110);
    await tx.update(serviceChargeItems).set({ sharePercent: String(percent), charge: "included", name: follows ? jobName(person.role, taken) : item.name, updatedAt: new Date() }).where(at);
  }
}

/** Which complexes pay for each person now. */
export async function chargesByPerson(db: Reader, organizationId: string): Promise<Map<string, NamedCharge[]>> {
  const rows = await db
    .select({ staffId: serviceChargeItems.staffId, projectId: projects.id, name: projects.name, percent: serviceChargeItems.sharePercent })
    .from(serviceChargeItems)
    .innerJoin(projects, eq(projects.id, serviceChargeItems.projectId))
    .where(and(eq(serviceChargeItems.organizationId, organizationId), eq(serviceChargeItems.source, "staff"), eq(serviceChargeItems.charge, "included"), isNull(serviceChargeItems.archivedAt)))
    .orderBy(projects.name);
  const out = new Map<string, NamedCharge[]>();
  for (const { staffId, percent, ...r } of rows) out.set(staffId!, [...(out.get(staffId!) ?? []), { ...r, percent: Number(percent) }]);
  return out;
}

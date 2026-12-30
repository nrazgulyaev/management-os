import "server-only";
import { eq, inArray } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { villaAcUnits } from "@/lib/db/schema/owner-agreements";
import { AC_KEYS, type AcCount, type AcKind } from "./ac-pure";

type Executor = Pick<DB, "select" | "insert" | "delete">;

/** The caller has already proved that these villas are in its company. */
export async function acOfVillas(db: Executor, villaIds: string[]): Promise<Map<string, AcCount[]>> {
  const out = new Map<string, AcCount[]>();
  if (villaIds.length === 0) return out;
  const rows = await db.select({ villaId: villaAcUnits.villaId, kind: villaAcUnits.kind, units: villaAcUnits.units }).from(villaAcUnits).where(inArray(villaAcUnits.villaId, villaIds));
  for (const r of rows) out.set(r.villaId, [...(out.get(r.villaId) ?? []), { kind: r.kind, units: r.units }]);
  return out;
}

/** Replaces the count of one villa. The caller has already proved that the villa is in the company. */
export async function saveAc(db: Executor, organizationId: string, villaId: string, units: AcCount[]): Promise<void> {
  await db.delete(villaAcUnits).where(eq(villaAcUnits.villaId, villaId));
  if (units.length) await db.insert(villaAcUnits).values(units.map((u) => ({ ...u, villaId, organizationId })));
}

/** ac_split, ac_cassette… of a posted form; null when the form has no such fields. */
export function acFields(form: FormData): Partial<Record<AcKind, unknown>> | null {
  if (!AC_KEYS.some((k) => form.has(`ac_${k}`))) return null;
  return Object.fromEntries(AC_KEYS.map((k) => [k, form.get(`ac_${k}`)]));
}

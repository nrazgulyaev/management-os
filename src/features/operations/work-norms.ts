import "server-only";

import { eq } from "drizzle-orm";
import { orgWorkNorms, staffDaysOff } from "@/lib/db/schema/work-norms";
import type { DbExecutor } from "@/features/availability/occupancy";
import { DEFAULT_NORMS, type DayOff, type WorkNorms } from "./workday-pure";

/** The company's norms; the defaults until somebody saves their own. */
export async function loadWorkNorms(db: DbExecutor, organizationId: string): Promise<WorkNorms & { saved: boolean }> {
  const [row] = await db.select().from(orgWorkNorms).where(eq(orgWorkNorms.organizationId, organizationId)).limit(1);
  if (!row) return { ...DEFAULT_NORMS, saved: false };
  const { organizationId: _org, updatedBy: _by, updatedAt: _at, opens, closes, ...rest } = row;
  return { ...rest, opens: opens.slice(0, 5), closes: closes.slice(0, 5), saved: true };
}

export async function loadDaysOff(db: DbExecutor, organizationId: string): Promise<Map<string, DayOff>> {
  const rows = await db.select().from(staffDaysOff).where(eq(staffDaysOff.organizationId, organizationId));
  return new Map(rows.map((r) => [r.userId, { weekdays: r.weekdays, awayFrom: r.awayFrom, awayTo: r.awayTo }]));
}

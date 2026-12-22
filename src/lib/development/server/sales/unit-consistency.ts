import "server-only";

import { getUnitAvailability } from "./unit-availability";
import { findMismatches, type CanonicalUnitState, type Mismatch } from "@/lib/development/sales/unit-availability-pure";

export interface ConsistencyRow {
  villaId: string;
  projectId: string;
  projectName: string;
  label: string;
  state: CanonicalUnitState;
  reason: string;
  mismatches: Mismatch[];
  fixable: boolean;
}

export interface ConsistencyReport {
  checked: number;
  rows: ConsistencyRow[];
}

/** Units whose stored board/record fields disagree with the canonical state. Org-scoped. */
export async function getConsistencyReport(organizationId: string): Promise<ConsistencyReport> {
  const units = await getUnitAvailability(organizationId);
  const rows: ConsistencyRow[] = [];
  for (const u of units) {
    const mismatches = findMismatches(u.state, u.stored);
    if (mismatches.length === 0) continue;
    rows.push({
      villaId: u.villaId,
      projectId: u.projectId,
      projectName: u.projectName,
      label: u.label,
      state: u.state,
      reason: u.reason,
      mismatches,
      fixable: mismatches.some((m) => m.fixable),
    });
  }
  return { checked: units.length, rows };
}

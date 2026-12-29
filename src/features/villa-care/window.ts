import "server-only";

import { hasPermission, type CurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { addDaysIso } from "@/features/availability/villa-availability";
import { safeQuery } from "@/lib/development/safe-query";
import { loadCareBoard, type CareBoard, type CareVisit } from "./board";

/**
 * The care visits of one calendar period for the person looking at it. Planned
 * visits are for everybody; suggestions only for those who can plan them.
 */
export async function careForWindow(input: { ctx: CurrentUserContext; start: string; nights: number }): Promise<{
  visits: CareVisit[];
  canPlan: boolean;
  bar: { setUp: boolean; visits: CareVisit[]; stuck: CareBoard["stuck"]; canPlan: boolean; canSetUp: boolean };
}> {
  const canPlan = hasPermission(input.ctx, "maintenance_intelligence.generate");
  const board = await safeQuery("villa-care.board", loadCareBoard({ organizationId: await requireOrgId(), since: input.start }), null);
  const end = addDaysIso(input.start, input.nights);
  const visits = (board?.visits ?? []).filter((v) => v.date >= input.start && v.date < end && (canPlan || v.state !== "suggested"));
  return {
    visits,
    canPlan,
    bar: {
      setUp: board?.setUp ?? false,
      visits,
      canPlan,
      stuck: canPlan ? (board?.stuck ?? []) : [],
      // When the board could not be read, do not invite anybody to set it up again.
      canSetUp: board !== null && hasPermission(input.ctx, "maintenance_intelligence.write"),
    },
  };
}

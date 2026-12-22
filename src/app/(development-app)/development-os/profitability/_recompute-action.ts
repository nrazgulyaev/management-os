"use server";

import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { recomputeAllProfitability } from "@/lib/development/server/profitability/profitability-aggregation";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Manual "Recompute" trigger for /development-os/profitability.
 *
 * Same engine the Sunday cron runs — rolls the dev budget + transaction
 * ledger into per-project cost pools and rewrites `unit_cost_allocations`.
 * Internal-only; the money/state write is audit-logged.
 */
export async function recomputeProfitabilityAction(): Promise<{
  projectsScanned: number;
  projectsRecomputed: number;
  allocationsWritten: number;
}> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();

  const run = await recomputeAllProfitability(
    undefined,
    ctx.appUser?.id ?? null,
    organizationId,
  );

  await recordAuditEvent({
    action: "profitability.recompute",
    entityType: "unit_cost_allocation",
    entityId: null,
    actorUserId: ctx.appUser?.id ?? null,
    metadata: {
      trigger: "manual",
      projectsScanned: run.projectsScanned,
      projectsRecomputed: run.projectsRecomputed,
      allocationsWritten: run.allocationsWritten,
    },
  });

  return {
    projectsScanned: run.projectsScanned,
    projectsRecomputed: run.projectsRecomputed,
    allocationsWritten: run.allocationsWritten,
  };
});
}

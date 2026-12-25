import "server-only";

import { and, eq, inArray, isNotNull, notInArray } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { milestones } from "@/lib/db/schema/milestones";
import { projectPermits } from "@/lib/db/schema/permits";
import { projects } from "@/lib/db/schema/projects";
import { contractGroups, contractMilestones } from "@/lib/db/schema/sales";
import { buildKeyDates, type KeyDate } from "./key-dates-pure";

/** Buyer payments, approvals and handover of one project. Counts, never amounts. */
export async function listKeyDates(projectId: string): Promise<KeyDate[]> {
  const db = requireDb();
  const organizationId = await requireOrgId();
  const [payments, permits, marks, [project]] = await Promise.all([
    db
      .select({ date: contractMilestones.expectedDueDate, status: contractMilestones.status })
      .from(contractMilestones)
      .innerJoin(contractGroups, eq(contractGroups.id, contractMilestones.contractGroupId))
      .where(
        and(
          eq(contractMilestones.organizationId, organizationId),
          eq(contractGroups.organizationId, organizationId),
          eq(contractGroups.projectId, projectId),
          notInArray(contractGroups.status, ["draft", "cancelled", "breached"]),
          notInArray(contractMilestones.status, ["waived", "cancelled"]),
          isNotNull(contractMilestones.expectedDueDate),
        ),
      ),
    db
      .select({ label: projectPermits.permitLabel, target: projectPermits.targetApprovalDate, actual: projectPermits.receivedAt })
      .from(projectPermits)
      .where(and(eq(projectPermits.organizationId, organizationId), eq(projectPermits.projectId, projectId), notInArray(projectPermits.status, ["rejected", "cancelled"]))),
    db
      .select({ kind: milestones.kind, label: milestones.name, target: milestones.targetDate, actual: milestones.actualDate })
      .from(milestones)
      .where(and(eq(milestones.organizationId, organizationId), eq(milestones.projectId, projectId), inArray(milestones.kind, ["permit", "handover"]))),
    db
      .select({ target: projects.targetHandoverDate })
      .from(projects)
      .where(and(eq(projects.organizationId, organizationId), eq(projects.id, projectId)))
      .limit(1),
  ]);
  return buildKeyDates({ payments, permits, milestones: marks, handover: project?.target ?? null });
}

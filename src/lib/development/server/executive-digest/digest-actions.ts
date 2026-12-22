"use server";
import "server-only";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { executiveDigests } from "@/lib/db/schema/executive";
import { requireOrgId } from "@/features/auth/require-org";
import {
  buildDigestSkeleton,
  nextDigestCode,
  type DigestContext,
} from "./digest-helpers";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

const codeSchema = z.string().min(2).max(80);

export async function generateDigest(args: {
  context: DigestContext;
  digestType: "weekly" | "monthly" | "quarterly" | "on_demand";
  metricsSnapshotId?: string;
}): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
  return userFacing(async () => {
  await requireOrgStaff();
  const db = getDb();
  if (!db) return { ok: false, error: "DB not configured" };
  // TENANT-1: generateDigest is called from both user actions and from
  // the monthly cron job. The cron path has no session and will throw.
  // TODO(cron): refactor cron caller to pass organizationId per digest.
  const organizationId = await requireOrgId();

  const skeleton = buildDigestSkeleton(args.context);
  const code = nextDigestCode(args.context.periodStart);
  const aiGenerated =
    !!process.env.ANTHROPIC_API_KEY && process.env.AI_DRY_RUN !== "1";

  try {
    await db
      .insert(executiveDigests)
      .values({
        organizationId,
        digestCode: code,
        periodLabel: args.context.periodLabel,
        periodStart: args.context.periodStart.toISOString().slice(0, 10),
        periodEnd: args.context.periodEnd.toISOString().slice(0, 10),
        digestType: args.digestType,
        executiveSummary: skeleton.executiveSummary,
        cashPositionSection: skeleton.cashPosition,
        projectProgressSection: skeleton.projectProgress,
        salesSection: skeleton.sales,
        investorSection: skeleton.investor,
        operationsSection: skeleton.operations,
        risksSection: skeleton.risks,
        keyWins: skeleton.keyWins,
        keyConcerns: skeleton.keyConcerns,
        recommendedActions: skeleton.recommendedActions,
        metricsSnapshotId: args.metricsSnapshotId ?? null,
        aiGenerated,
        aiProvider: aiGenerated ? "anthropic" : null,
        aiModel: aiGenerated ? "claude-opus-4-7" : null,
        status: "draft",
      })
      .onConflictDoNothing({ target: executiveDigests.digestCode });
    return { ok: true, code };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "unknown error"),
    };
  }
});
}

export async function approveDigest(args: {
  digestCode: string;
  userId: string;
}): Promise<{ ok: boolean; error?: string }> {
  return userFacing(async () => {
  await requireOrgStaff();
  const code = codeSchema.parse(args.digestCode);
  const db = getDb();
  if (!db) return { ok: false, error: "DB not configured" };
  const organizationId = await requireOrgId();
  try {
    await db
      .update(executiveDigests)
      .set({
        status: "approved",
        approvedBy: args.userId,
        approvedAt: new Date(),
      })
      .where(
        and(
          eq(executiveDigests.digestCode, code),
          eq(executiveDigests.organizationId, organizationId),
        ),
      );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e, "unknown") };
  }
});
}

export async function distributeDigest(args: {
  digestCode: string;
  recipients: Array<{ recipientType: string; recipientId: string }>;
}): Promise<{ ok: boolean; error?: string }> {
  return userFacing(async () => {
  await requireOrgStaff();
  const code = codeSchema.parse(args.digestCode);
  const db = getDb();
  if (!db) return { ok: false, error: "DB not configured" };
  const organizationId = await requireOrgId();
  try {
    const distributedAt = new Date().toISOString();
    const distributedTo = args.recipients.map((r) => ({
      ...r,
      distributedAt,
    }));
    await db
      .update(executiveDigests)
      .set({
        status: "distributed",
        distributedTo,
      })
      .where(
        and(
          eq(executiveDigests.digestCode, code),
          eq(executiveDigests.organizationId, organizationId),
        ),
      );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e, "unknown") };
  }
});
}

export async function editDigestSection(args: {
  digestCode: string;
  section:
    | "executiveSummary"
    | "cashPosition"
    | "projectProgress"
    | "sales"
    | "investor"
    | "operations"
    | "risks";
  content: string;
}): Promise<{ ok: boolean; error?: string }> {
  return userFacing(async () => {
  await requireOrgStaff();
  const code = codeSchema.parse(args.digestCode);
  const db = getDb();
  if (!db) return { ok: false, error: "DB not configured" };
  const map: Record<string, keyof typeof executiveDigests.$inferInsert> = {
    executiveSummary: "executiveSummary",
    cashPosition: "cashPositionSection",
    projectProgress: "projectProgressSection",
    sales: "salesSection",
    investor: "investorSection",
    operations: "operationsSection",
    risks: "risksSection",
  };
  const col = map[args.section];
  if (!col) return { ok: false, error: "Invalid section" };
  const organizationId = await requireOrgId();
  try {
    await db
      .update(executiveDigests)
      .set({ [col]: args.content })
      .where(
        and(
          eq(executiveDigests.digestCode, code),
          eq(executiveDigests.organizationId, organizationId),
        ),
      );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e, "unknown") };
  }
});
}

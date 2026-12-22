"use server";

import { isUniqueViolation } from "@/lib/db/errors";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import {
  capitalCalls,
  capitalCallAllocations,
  type CapitalCallKind,
} from "@/lib/db/schema/capital-calls";
import { capitalCommitments } from "@/lib/db/schema/investor-capital";
import { projects } from "@/lib/db/schema/projects";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listKycBlockedInvestors } from "@/lib/investor-kyc/core";
import { recordAuditEvent } from "@/features/audit/services";
import { draftCapitalCall } from "@/features/investors/capital-call-issuer";
import { creditCapitalCallReceipt } from "@/lib/development/server/capital-call-receipt";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * W1a — Issue a capital call against a project's LPs.
 *
 * The pro-rata split is re-derived SERVER-SIDE from the project's live
 * commitments (we never trust client-supplied per-LP amounts). Money is
 * carried as USD MINOR units (cents): `draftCapitalCall` does exact
 * integer pro-rata over cents (no float drift), and we convert cents →
 * `numeric(14,2)` USD majors only at the DB boundary.
 *
 * Inserts one `capital_calls` row (status `issued`) + one
 * `capital_call_allocations` row per LP, all in a single transaction, then
 * audit-logs. Permission: internal user + org scope.
 */

const CAPITAL_CALL_KINDS = [
  "initial",
  "construction_milestone",
  "overrun",
  "bridge",
  "final",
] as const satisfies readonly CapitalCallKind[];

const issueCapitalCallSchema = z.object({
  projectId: z.string().uuid(),
  /** Total to raise, in USD MINOR units (cents). */
  totalUsdMinor: z.union([z.bigint(), z.string(), z.number()]),
  kind: z.enum(CAPITAL_CALL_KINDS).default("construction_milestone"),
  purpose: z.string().min(1).max(2000),
  /** ISO date (YYYY-MM-DD). Defaults to today if omitted. */
  noticeAt: z.string().optional().nullable(),
  /** ISO date (YYYY-MM-DD). */
  dueAt: z.string().min(1),
});

export type IssueCapitalCallInput = z.input<typeof issueCapitalCallSchema>;

export interface IssueCapitalCallResult {
  id: string;
  ref: string;
  number: number;
  totalUsdMinor: string;
  allocationCount: number;
}

const toCents = (v: bigint | string | number): bigint => {
  if (typeof v === "bigint") return v;
  return BigInt(typeof v === "number" ? Math.round(v) : v);
};

/** cents (bigint) → "1234.56" string for a numeric(14,2) column. */
const centsToNumericString = (cents: bigint): string => {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${neg ? "-" : ""}${whole.toString()}.${frac}`;
};

export async function issueCapitalCallAction(
  input: IssueCapitalCallInput,
): Promise<IssueCapitalCallResult> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = issueCapitalCallSchema.parse(input);
  const db = requireDb();

  const totalCents = toCents(parsed.totalUsdMinor);
  if (totalCents <= 0n) {
    throw new Error("Capital call total must be greater than zero.");
  }
  // draftCapitalCall operates on JS `number`; cents fit safely under
  // Number.MAX_SAFE_INTEGER (~9.007e15 cents = ~$90T) for realistic calls.
  if (totalCents > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Capital call total is too large to allocate safely.");
  }

  const noticeAt = parsed.noticeAt
    ? new Date(parsed.noticeAt)
    : new Date();
  const dueAt = new Date(parsed.dueAt);
  if (Number.isNaN(dueAt.getTime())) {
    throw new Error("Invalid due date.");
  }

  // Pull the project + its live active commitments. Re-deriving the
  // pro-rata split here (rather than trusting the client) is the whole
  // point of doing this server-side.
  const [project] = await db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(
      and(
        eq(projects.id, parsed.projectId),
        eq(projects.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!project) {
    throw new Error("Project not found.");
  }

  const commitmentRows = await db
    .select({
      id: capitalCommitments.id,
      investorId: capitalCommitments.investorId,
      committedUsdMinor: capitalCommitments.committedAmountUsdMinor,
    })
    .from(capitalCommitments)
    .where(
      sql`${capitalCommitments.projectId} = ${parsed.projectId} AND ${capitalCommitments.status} = 'active'`,
    );

  if (commitmentRows.length === 0) {
    throw new Error(
      "Project has no active commitments to allocate a capital call against.",
    );
  }

  // KYC gate (Phase 4 #3): every investor being called must have approved KYC
  // (or an explicit operator override) — name the blockers so ops can act.
  const kycBlocked = await listKycBlockedInvestors(
    db,
    organizationId,
    Array.from(new Set(commitmentRows.map((c) => c.investorId))),
  );
  if (kycBlocked.length > 0) {
    throw new Error(
      `Cannot issue the capital call — KYC not approved for: ${kycBlocked
        .map((b) => `${b.legalName} (${b.investorCode})`)
        .join(", ")}. Approve their KYC on the investor page, or record an explicit operator override with a reason.`,
    );
  }

  const totalCommitted = commitmentRows.reduce(
    (n, c) => n + BigInt(c.committedUsdMinor),
    0n,
  );
  if (totalCommitted <= 0n) {
    throw new Error("Project's total committed capital is zero.");
  }

  // Map investorId → committed share. Multiple commitments per investor
  // on one project are collapsed onto the investor (allocations FK is to
  // investors.id), summing their committed amounts.
  const byInvestor = new Map<string, bigint>();
  for (const c of commitmentRows) {
    byInvestor.set(
      c.investorId,
      (byInvestor.get(c.investorId) ?? 0n) + BigInt(c.committedUsdMinor),
    );
  }

  const lps = Array.from(byInvestor.entries()).map(([investorId, committed]) => ({
    lpId: investorId,
    pctOfFund:
      Number((committed * 1_000_000n) / totalCommitted) / 10_000,
  }));

  // Build a project ref slug from the name (uppercase alnum, max 6).
  const slug =
    project.name
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 6) || "PROJ";

  // The call sequence number is derived from COUNT(*)+1, which is racy
  // against concurrent issues on the same project: two callers can compute
  // the same number → the same ref → a UNIQUE violation on `capital_calls.ref`.
  // Derive the number INSIDE the transaction and bound-retry the whole txn
  // body on a Postgres unique_violation (SQLSTATE 23505), recomputing the
  // count → ref each attempt so concurrent issues serialize onto distinct
  // refs instead of throwing a raw collision error to the user.
  const MAX_REF_ATTEMPTS = 5;
  let result:
    | {
        id: string;
        ref: string;
        number: number;
        allocationCount: number;
        allocatedTotal: number;
      }
    | null = null;

  for (let attempt = 0; attempt < MAX_REF_ATTEMPTS; attempt += 1) {
    try {
      result = await db.transaction(async (tx) => {
        const [countRow] = await tx.execute(sql`
          SELECT count(*)::int AS n FROM capital_calls WHERE project_id = ${parsed.projectId}
        `);
        const number =
          Number((countRow as Record<string, unknown> | undefined)?.n ?? 0) + 1;
        // `capital_calls.ref` is unique ACROSS ALL TENANTS, so a name slug +
        // per-project counter collides for any two projects whose names share
        // their first 6 alnum chars (retrying recomputed the same ref forever).
        // Add a project-id fragment; widen it on retry to escape the rare
        // fragment collision.
        const projectTag = parsed.projectId
          .replace(/-/g, "")
          .slice(0, attempt === 0 ? 4 : 8)
          .toUpperCase();
        const ref = `CC-${slug}-${projectTag}-${String(number).padStart(4, "0")}`;

        // Exact integer pro-rata over cents — sum always equals totalCents.
        const draft = draftCapitalCall({
          fundId: parsed.projectId,
          number,
          totalUsd: Number(totalCents),
          purpose: parsed.purpose,
          noticeAt: noticeAt.toISOString(),
          dueAt: dueAt.toISOString(),
          lps,
        });

        const [call] = await tx
          .insert(capitalCalls)
          .values({
            organizationId,
            projectId: parsed.projectId,
            ref,
            kind: parsed.kind,
            issuedAt: new Date(),
            dueAt,
            totalUsd: centsToNumericString(totalCents),
            status: "issued",
            notes: parsed.purpose,
            createdByUserId: ctx.appUser?.id ?? null,
          })
          .returning({ id: capitalCalls.id, ref: capitalCalls.ref });

        if (draft.allocations.length > 0) {
          await tx.insert(capitalCallAllocations).values(
            draft.allocations.map((a) => ({
              callId: call.id,
              investorId: a.lpId,
              allocatedUsd: centsToNumericString(BigInt(Math.round(a.amount))),
            })),
          );
        }

        return {
          id: call.id,
          ref: call.ref,
          number,
          allocationCount: draft.allocations.length,
          allocatedTotal: draft.allocatedTotal,
        };
      });
      break;
    } catch (err) {
      // Retry only on a ref UNIQUE collision (Postgres unique_violation,
      // SQLSTATE 23505); rethrow anything else immediately. The pg error
      // carries `.code === "23505"` and its message also includes it — match
      // both for robustness (mirrors the 23505 handling elsewhere in src).
      const isUnique = isUniqueViolation(err);
      if (isUnique && attempt < MAX_REF_ATTEMPTS - 1) {
        continue;
      }
      throw err;
    }
  }

  if (!result) {
    throw new Error(
      "Could not allocate a unique capital-call reference after several attempts. Please retry.",
    );
  }

  await recordAuditEvent({
    actorUserId: ctx.appUser?.id ?? null,
    action: "capital_call.issue",
    entityType: "capital_call",
    entityId: result.id,
    after: {
      ref: result.ref,
      projectId: parsed.projectId,
      organizationId,
      kind: parsed.kind,
      totalUsdMinor: totalCents.toString(),
      dueAt: dueAt.toISOString(),
      allocationCount: result.allocationCount,
    },
    metadata: {
      purpose: parsed.purpose,
      allocatedTotalCents: result.allocatedTotal,
    },
  });

  return {
    id: result.id,
    ref: result.ref,
    number: result.number,
    totalUsdMinor: totalCents.toString(),
    allocationCount: result.allocationCount,
  };
});
}

// ---------------------------------------------------------------------------
// W1c — Record a wire receipt against one capital-call allocation.
//
// Sets received_usd / received_at / wire_ref on the allocation, CREDITS the
// investor's wallet(s) exactly once (see capital-call-receipt.ts), then
// recomputes the parent call's status (issued → partial → received) from
// the aggregate of its allocations, all in one transaction. The allocation
// is reached ONLY through its parent call, whose organization_id must match
// the caller's org — so a foreign allocation id cannot be written.
// ---------------------------------------------------------------------------

const recordReceivedSchema = z.object({
  allocationId: z.string().uuid(),
  /** Amount received in USD MINOR units (cents). */
  receivedUsdMinor: z.union([z.bigint(), z.string(), z.number()]),
  /** ISO date (YYYY-MM-DD). */
  receivedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  wireRef: z.string().min(1).max(120),
});

export type RecordCapitalReceivedInput = z.input<typeof recordReceivedSchema>;

export interface RecordCapitalReceivedResult {
  allocationId: string;
  callId: string;
  callStatus: "issued" | "partial" | "received";
  /** Wallet credits made by THIS call (empty on an exact repeat). */
  walletCredits: Array<{ commitmentId: string; usdMinor: string }>;
  /** True when this exact receipt had already been credited (nothing new happened). */
  alreadyCredited: boolean;
}

export async function recordCapitalReceivedAction(
  input: RecordCapitalReceivedInput,
): Promise<RecordCapitalReceivedResult> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = recordReceivedSchema.parse(input);
  const db = requireDb();

  const receivedCents = toCents(parsed.receivedUsdMinor);
  if (receivedCents <= 0n) {
    throw new Error("Received amount must be greater than zero.");
  }
  const receivedAt = new Date(parsed.receivedAt + "T12:00:00Z");
  if (Number.isNaN(receivedAt.getTime())) {
    throw new Error("Invalid received date.");
  }

  const result = await db.transaction(async (tx) => {
    // Resolve the allocation's parent call AND org-gate it in one read.
    // The allocation row is LOCKED so a double click / concurrent submit
    // serialises: the second one sees the credit made by the first.
    const [row] = await tx
      .select({
        allocationId: capitalCallAllocations.id,
        callId: capitalCalls.id,
        callRef: capitalCalls.ref,
        callStatus: capitalCalls.status,
        projectId: capitalCalls.projectId,
        dueAt: capitalCalls.dueAt,
        investorId: capitalCallAllocations.investorId,
      })
      .from(capitalCallAllocations)
      .innerJoin(
        capitalCalls,
        eq(capitalCallAllocations.callId, capitalCalls.id),
      )
      .where(
        and(
          eq(capitalCallAllocations.id, parsed.allocationId),
          eq(capitalCalls.organizationId, organizationId),
        ),
      )
      .for("update", { of: capitalCallAllocations })
      .limit(1);
    if (!row) {
      throw new Error("Capital-call allocation not found.");
    }
    if (row.callStatus === "cancelled") {
      throw new Error("This capital call has been cancelled.");
    }

    // Credit the investor's wallet(s) exactly once (migration 0230). Throws
    // (rolling the whole transaction back) if there is nothing to credit.
    const credit = await creditCapitalCallReceipt(tx, {
      organizationId,
      allocationId: row.allocationId,
      callRef: row.callRef,
      projectId: row.projectId,
      investorId: row.investorId,
      receivedCents,
      receivedAt,
      dueDate: row.dueAt.toISOString().slice(0, 10),
      wireRef: parsed.wireRef,
      actorUserId: ctx.appUser?.id ?? null,
    });

    // An exact repeat of an already-credited receipt changes nothing.
    if (!credit.alreadyCredited) {
      await tx
        .update(capitalCallAllocations)
        .set({
          receivedUsd: centsToNumericString(receivedCents),
          receivedAt,
          wireRef: parsed.wireRef,
        })
        .where(eq(capitalCallAllocations.id, row.allocationId));
    }

    // Recompute the parent call status from its allocations.
    const [agg] = await tx.execute(sql`
      SELECT
        count(*)::int AS total,
        count(received_at)::int AS paid,
        coalesce(sum(received_usd), 0)::numeric AS received_total,
        coalesce(sum(allocated_usd), 0)::numeric AS allocated_total
      FROM capital_call_allocations
      WHERE call_id = ${row.callId}
    `);
    const a = (agg ?? {}) as Record<string, unknown>;
    const total = Number(a.total ?? 0);
    const paid = Number(a.paid ?? 0);
    const receivedTotal = Number(a.received_total ?? 0);
    const allocatedTotal = Number(a.allocated_total ?? 0);

    const nextStatus: "issued" | "partial" | "received" =
      paid >= total && total > 0 && receivedTotal + 0.005 >= allocatedTotal
        ? "received"
        : paid > 0
          ? "partial"
          : "issued";

    await tx
      .update(capitalCalls)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(capitalCalls.id, row.callId));

    return {
      callId: row.callId,
      callStatus: nextStatus,
      credits: credit.credits,
      alreadyCredited: credit.alreadyCredited,
    };
  });

  await recordAuditEvent({
    actorUserId: ctx.appUser?.id ?? null,
    action: "capital_call.receipt",
    entityType: "capital_call_allocation",
    entityId: parsed.allocationId,
    after: {
      callId: result.callId,
      organizationId,
      receivedUsdMinor: receivedCents.toString(),
      receivedAt: receivedAt.toISOString(),
      wireRef: parsed.wireRef,
      callStatus: result.callStatus,
      walletCredits: result.credits,
      alreadyCredited: result.alreadyCredited,
    },
  });

  revalidatePath(`/development-os/cfo/capital-calls/${result.callId}`);
  revalidatePath("/development-os/cfo/capital-calls");
  revalidatePath("/development-os/cfo");

  return {
    allocationId: parsed.allocationId,
    callId: result.callId,
    callStatus: result.callStatus,
    walletCredits: result.credits.map((c) => ({ commitmentId: c.commitmentId, usdMinor: c.usdMinor })),
    alreadyCredited: result.alreadyCredited,
  };
});
}

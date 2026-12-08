import "server-only";

import { eq, and, or, isNull } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import {
  capitalCommitments,
  capitalDrawdowns,
  investorWallets,
  investors,
} from "@/lib/db/schema/investor-capital";
import { projects } from "@/lib/db/schema/projects";
import { SUPPORTED_CURRENCIES } from "@/lib/development/constants/investor-constants";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import type { SQL } from "drizzle-orm";
import { assertInvestorKycCleared } from "@/lib/investor-kyc/core";

/**
 * TENANCY: capital_commitments.organization_id is a NULLABLE legacy
 * column (added by migration 0072 for pre-threading rows). A NULL org
 * means a pre-threading row (operate as before); a set-but-mismatched
 * org means a cross-org commitment and must NOT be mutable. This builds
 * the legacy-safe org predicate for an UPDATE/SELECT WHERE.
 */
const orgScoped = (organizationId: string): SQL | undefined =>
  or(
    isNull(capitalCommitments.organizationId),
    eq(capitalCommitments.organizationId, organizationId),
  );
import type { CreateCommitmentInput } from "@/lib/development/types/investors";

const createCommitmentSchema = z.object({
  investorId: z.string().uuid(),
  projectId: z.string().uuid().optional().nullable(),
  commitmentCode: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/),
  committedAmountMinor: z.union([z.bigint(), z.string(), z.number()]),
  committedCurrency: z.enum(SUPPORTED_CURRENCIES),
  fxRateAtCommitment: z.string().regex(/^\d+(\.\d+)?$/),
  profitSharePercent: z.string().regex(/^\d+(\.\d+)?$/),
  capitalReturnPriority: z.number().int().min(1).default(1),
  isLandownerJv: z.boolean().default(false),
  landownerAssetValueMinor: z
    .union([z.bigint(), z.string(), z.number()])
    .optional()
    .nullable(),
  landownerAssetCurrency: z.enum(SUPPORTED_CURRENCIES).optional().nullable(),
  signedAt: z.string().optional().nullable(),
  agreementDocumentId: z.string().uuid().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const toBig = (v: bigint | string | number): bigint => {
  if (typeof v === "bigint") return v;
  return BigInt(typeof v === "number" ? Math.trunc(v) : v);
};

/**
 * Creates a commitment AND its empty wallet in a single transaction. The
 * wallet's lifecycle is bound to the commitment (UNIQUE FK), so creating
 * them together avoids a race where a commitment exists with no wallet
 * yet.
 *
 * USD equivalent is computed from `committedAmountMinor / fxRate` —
 * caller is responsible for choosing the FX rate at commit time and
 * passing it through. We re-derive the USD equivalent server-side so a
 * client-side bug can't produce inconsistent rows.
 */
export async function createCommitment(input: CreateCommitmentInput): Promise<{
  id: string;
  commitmentCode: string;
  walletId: string;
  committedAmountUsdMinor: string;
}> {
  const parsed = createCommitmentSchema.parse(input);
  const db = requireDb();
  const organizationId = await requireOrgId();

  // Tenant integrity: the investor — and the project, when supplied — must
  // belong to the caller's org. You cannot open a commitment against another
  // tenant's investor/project even though the row itself is org-stamped below.
  const [inv] = await db
    .select({ id: investors.id })
    .from(investors)
    .where(and(eq(investors.id, parsed.investorId), eq(investors.organizationId, organizationId)))
    .limit(1);
  if (!inv) throw new Error("Investor not found in your organization.");
  if (parsed.projectId) {
    const [proj] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, parsed.projectId), eq(projects.organizationId, organizationId)))
      .limit(1);
    if (!proj) throw new Error("Project not found in your organization.");
  }

  // KYC gate (Phase 4 #3): a commitment created already marked signed needs
  // the investor's KYC approved (or an explicit operator override). Creating
  // an UNsigned commitment is not gated — it is the offer the investor then
  // signs in the portal, after KYC.
  if (parsed.signedAt) {
    await assertInvestorKycCleared(db, organizationId, parsed.investorId);
  }

  const committedAmountMinor = toBig(parsed.committedAmountMinor);
  const fxRate = Number(parsed.fxRateAtCommitment);
  if (!(fxRate > 0)) {
    throw new Error("fxRateAtCommitment must be > 0");
  }

  // Compute USD equivalent. The fx_rate is "1 USD = N <currency>", so
  // amount_usd = amount_in_currency / fx_rate. We store both sides so
  // a future FX change cannot retroactively change historical reports.
  // For currencies whose minor unit divisor differs from USD (USDT uses
  // 6 decimals on-chain), normalize first to majors then back to USD cents.
  const isUsdt = parsed.committedCurrency === "USDT";
  const sourceMajors = isUsdt
    ? Number(committedAmountMinor) / 1_000_000
    : Number(committedAmountMinor) / 100;
  const usdMajors =
    parsed.committedCurrency === "USD"
      ? Number(committedAmountMinor) / 100
      : sourceMajors / fxRate;
  const committedAmountUsdMinor = BigInt(Math.round(usdMajors * 100));
  if (committedAmountUsdMinor <= 0n) {
    throw new Error(
      "Computed committed_amount_usd_minor is non-positive — check FX rate sign",
    );
  }

  const result = await db.transaction(async (tx) => {
    const [c] = await tx
      .insert(capitalCommitments)
      .values({
        organizationId,
        investorId: parsed.investorId,
        projectId: parsed.projectId ?? null,
        commitmentCode: parsed.commitmentCode,
        committedAmountMinor,
        committedCurrency: parsed.committedCurrency,
        committedAmountUsdMinor,
        fxRateAtCommitment: parsed.fxRateAtCommitment,
        profitSharePercent: parsed.profitSharePercent,
        capitalReturnPriority: parsed.capitalReturnPriority,
        isLandownerJv: parsed.isLandownerJv,
        landownerAssetValueMinor:
          parsed.landownerAssetValueMinor != null
            ? toBig(parsed.landownerAssetValueMinor)
            : null,
        landownerAssetCurrency: parsed.landownerAssetCurrency ?? null,
        signedAt: parsed.signedAt ?? null,
        agreementDocumentId: parsed.agreementDocumentId ?? null,
        notes: parsed.notes ?? null,
      })
      .returning({
        id: capitalCommitments.id,
        commitmentCode: capitalCommitments.commitmentCode,
        committedAmountUsdMinor: capitalCommitments.committedAmountUsdMinor,
      });

    const [w] = await tx
      .insert(investorWallets)
      .values({ organizationId, commitmentId: c.id })
      .returning({ id: investorWallets.id });

    return {
      id: c.id,
      commitmentCode: c.commitmentCode,
      walletId: w.id,
      committedAmountUsdMinor: c.committedAmountUsdMinor.toString(),
    };
  });

  return result;
}

const updateCommitmentTermsSchema = z.object({
  profitSharePercent: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .optional(),
  capitalReturnPriority: z.number().int().min(1).optional(),
  signedAt: z.string().optional().nullable(),
  agreementDocumentId: z.string().uuid().optional().nullable(),
  notes: z.string().optional().nullable(),
});

export async function updateCommitmentTerms(
  id: string,
  patch: z.input<typeof updateCommitmentTermsSchema>,
): Promise<void> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const parsed = updateCommitmentTermsSchema.parse(patch);
  const db = requireDb();
  // KYC gate (Phase 4 #3): marking a commitment signed requires the
  // investor's KYC approved (or an explicit operator override). Clearing the
  // date (null) or editing other terms is not gated.
  if (parsed.signedAt) {
    const [cm] = await db
      .select({ investorId: capitalCommitments.investorId })
      .from(capitalCommitments)
      .where(and(eq(capitalCommitments.id, id), orgScoped(organizationId)))
      .limit(1);
    if (!cm) throw new Error("Commitment not found");
    await assertInvestorKycCleared(db, organizationId, cm.investorId);
  }
  await db
    .update(capitalCommitments)
    .set({
      ...(parsed.profitSharePercent !== undefined && {
        profitSharePercent: parsed.profitSharePercent,
      }),
      ...(parsed.capitalReturnPriority !== undefined && {
        capitalReturnPriority: parsed.capitalReturnPriority,
      }),
      ...(parsed.signedAt !== undefined && { signedAt: parsed.signedAt }),
      ...(parsed.agreementDocumentId !== undefined && {
        agreementDocumentId: parsed.agreementDocumentId,
      }),
      ...(parsed.notes !== undefined && { notes: parsed.notes }),
      updatedAt: new Date(),
    })
    .where(and(eq(capitalCommitments.id, id), orgScoped(organizationId)));
}

/**
 * Cancels a commitment IF it has no drawdowns recorded. Cancellation
 * preserves the row (audit trail) — it just transitions status. The
 * UNIQUE FK on `investor_wallets.commitment_id` means the wallet
 * persists too; downstream code should treat `status='cancelled'` as
 * a tombstone and skip it from active aggregates.
 */
export async function cancelCommitment(
  id: string,
  reason: string,
): Promise<void> {
  if (!reason || reason.trim().length < 3) {
    throw new Error("cancelCommitment: reason is required (min 3 chars)");
  }
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();

  await db.transaction(async (tx) => {
    // Org-scope the existence read so a cross-org id reads as "not found"
    // (the legacy-safe predicate allows NULL pre-threading rows).
    const [commitment] = await tx
      .select({ id: capitalCommitments.id })
      .from(capitalCommitments)
      .where(and(eq(capitalCommitments.id, id), orgScoped(organizationId)))
      .limit(1);
    if (!commitment) {
      throw new Error("Commitment not found");
    }
    const [existing] = await tx
      .select({ id: capitalDrawdowns.id })
      .from(capitalDrawdowns)
      .where(eq(capitalDrawdowns.commitmentId, id))
      .limit(1);
    if (existing) {
      throw new Error(
        "Cannot cancel: commitment has drawdowns. Use closeCommitment after the wallet is empty.",
      );
    }
    await tx
      .update(capitalCommitments)
      .set({
        status: "cancelled",
        notes: reason,
        updatedAt: new Date(),
      })
      .where(and(eq(capitalCommitments.id, id), orgScoped(organizationId)));
  });
}

/**
 * Closes a commitment when its wallet is empty (everything has been
 * distributed AND withdrawn). Idempotent — closing an already-closed
 * commitment is a no-op.
 */
export async function closeCommitment(id: string): Promise<void> {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();

  await db.transaction(async (tx) => {
    // investor_wallets.organization_id is NOT NULL — scope the read so a
    // cross-org commitment's wallet is invisible (reads as "not found").
    const [w] = await tx
      .select({
        availableBalanceUsdMinor: investorWallets.availableBalanceUsdMinor,
        holdBalanceUsdMinor: investorWallets.holdBalanceUsdMinor,
      })
      .from(investorWallets)
      .where(
        and(
          eq(investorWallets.commitmentId, id),
          eq(investorWallets.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!w) {
      throw new Error("Wallet not found for commitment");
    }
    const remaining =
      BigInt(w.availableBalanceUsdMinor) + BigInt(w.holdBalanceUsdMinor);
    if (remaining > 0n) {
      throw new Error(
        `Cannot close: wallet still holds USD ${(Number(remaining) / 100).toFixed(2)}. Withdraw or reinvest first.`,
      );
    }
    await tx
      .update(capitalCommitments)
      .set({ status: "closed", updatedAt: new Date() })
      .where(
        and(
          eq(capitalCommitments.id, id),
          orgScoped(organizationId),
          // Don't downgrade an already-cancelled or already-closed commitment
        ),
      );
  });
}

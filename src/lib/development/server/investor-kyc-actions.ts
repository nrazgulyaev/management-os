"use server";

/**
 * Operator-side investor KYC review (Stage 10.7 Phase 4 #3).
 *
 * Public RPCs: internal user + org required; every id is verified against the
 * caller's org inside core. The client never supplies an organization id.
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  reviewKycCore,
  setKycOverrideCore,
  type Actor,
  type CoreResult,
} from "@/lib/investor-kyc/core";
import { userFacing } from "@/lib/errors/user-error-pure";

const idSchema = z.string().uuid();

async function operator(): Promise<{ organizationId: string; actor: Actor }> {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  const h = await headers();
  return {
    organizationId,
    actor: {
      userId: ctx.appUser?.id ?? null,
      ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: h.get("user-agent") ?? null,
    },
  };
}

function refresh() {
  revalidatePath("/development-os/investors", "layout");
}

export async function approveInvestorKycAction(investorId: string): Promise<CoreResult> {
  return userFacing(async () => {
  const { organizationId, actor } = await operator();
  if (!idSchema.safeParse(investorId).success) return { ok: false, error: "Invalid investor." };
  const res = await reviewKycCore(requireDb(), { organizationId, investorId, decision: "approve", actor });
  refresh();
  return res;
});
}

export async function rejectInvestorKycAction(
  investorId: string,
  reason: string,
): Promise<CoreResult> {
  return userFacing(async () => {
  const { organizationId, actor } = await operator();
  if (!idSchema.safeParse(investorId).success) return { ok: false, error: "Invalid investor." };
  const res = await reviewKycCore(requireDb(), {
    organizationId,
    investorId,
    decision: "reject",
    reason: typeof reason === "string" ? reason : "",
    actor,
  });
  refresh();
  return res;
});
}

/** Explicit, audited operator override of the KYC gate (reason required). */
export async function grantInvestorKycOverrideAction(
  investorId: string,
  reason: string,
): Promise<CoreResult> {
  return userFacing(async () => {
  const { organizationId, actor } = await operator();
  if (!idSchema.safeParse(investorId).success) return { ok: false, error: "Invalid investor." };
  const res = await setKycOverrideCore(requireDb(), {
    organizationId,
    investorId,
    reason: typeof reason === "string" ? reason : "",
    actor,
  });
  refresh();
  return res;
});
}

export async function clearInvestorKycOverrideAction(investorId: string): Promise<CoreResult> {
  return userFacing(async () => {
  const { organizationId, actor } = await operator();
  if (!idSchema.safeParse(investorId).success) return { ok: false, error: "Invalid investor." };
  const res = await setKycOverrideCore(requireDb(), { organizationId, investorId, reason: null, actor });
  refresh();
  return res;
});
}

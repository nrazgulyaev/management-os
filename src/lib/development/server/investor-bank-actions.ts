"use server";

/**
 * GP-side payout-account approval + investor classification (Wave 10 D).
 * Public RPCs: `investors.manage` permission + org from the session. The
 * approver identity comes from the session, so self-approval is refused in core.
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  decideBankRequestCore,
  saveClassificationCore,
  type BankActor,
  type BankCoreResult,
} from "@/lib/investor-bank/core";
import { userFacing } from "@/lib/errors/user-error-pure";

const idSchema = z.string().uuid();

async function operator(): Promise<{ organizationId: string; actor: BankActor }> {
  const ctx = await requirePermission("investors.manage");
  const organizationId = await requireOrgId();
  const h = await headers();
  return {
    organizationId,
    actor: {
      appUserId: ctx.appUser?.id ?? null,
      ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: h.get("user-agent") ?? null,
    },
  };
}

export async function approvePayoutAccountAction(requestId: string): Promise<BankCoreResult> {
  return userFacing(async () => {
  const { organizationId, actor } = await operator();
  if (!idSchema.safeParse(requestId).success) return { ok: false, error: "Invalid request." };
  const res = await decideBankRequestCore(requireDb(), { organizationId, requestId, decision: "approve", actor });
  revalidatePath("/development-os/investors", "layout");
  return res;
});
}

export async function rejectPayoutAccountAction(requestId: string, reason: string): Promise<BankCoreResult> {
  return userFacing(async () => {
  const { organizationId, actor } = await operator();
  if (!idSchema.safeParse(requestId).success) return { ok: false, error: "Invalid request." };
  const res = await decideBankRequestCore(requireDb(), {
    organizationId,
    requestId,
    decision: "reject",
    note: typeof reason === "string" ? reason : "",
    actor,
  });
  revalidatePath("/development-os/investors", "layout");
  return res;
});
}

export async function saveInvestorClassificationAction(
  investorId: string,
  fields: {
    investorKind: string;
    residencyStatus: string;
    taxResidencyCountry?: string;
    accreditation: string;
    accreditationEvidence?: string;
    isPep: boolean;
    pepNote?: string;
    sourceOfFunds?: string;
  },
): Promise<BankCoreResult> {
  return userFacing(async () => {
  const { organizationId, actor } = await operator();
  if (!idSchema.safeParse(investorId).success) return { ok: false, error: "Invalid investor." };
  const res = await saveClassificationCore(requireDb(), {
    organizationId,
    investorId,
    actor,
    fields: { ...(fields as Record<string, unknown>) },
  });
  revalidatePath("/development-os/investors", "layout");
  revalidatePath("/investor-portal/profile");
  return res;
});
}

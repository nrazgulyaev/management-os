"use server";

/**
 * Investor-portal payout-account actions. Public RPCs: the investor and the
 * organization are resolved ONLY from the portal session; nothing identifying
 * is accepted from the client except the request id (re-verified in core
 * against investor + org).
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { investors } from "@/lib/db/schema/investor-capital";
import { requireInvestorSession } from "./session";
import {
  cancelBankRequestCore,
  submitBankRequestCore,
  type BankActor,
  type BankCoreResult,
} from "@/lib/investor-bank/core";
import { userFacing } from "@/lib/errors/user-error-pure";

async function portalContext(): Promise<{ organizationId: string; investorId: string; actor: BankActor }> {
  const session = await requireInvestorSession();
  const db = requireDb();
  const [inv] = await db
    .select({ organizationId: investors.organizationId })
    .from(investors)
    .where(eq(investors.id, session.investorId))
    .limit(1);
  if (!inv) throw new Error("Investor not found.");
  const h = await headers();
  return {
    organizationId: inv.organizationId,
    investorId: session.investorId,
    actor: {
      appUserId: session.appUserId,
      ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: h.get("user-agent") ?? null,
    },
  };
}

export async function submitPayoutAccountRequestAction(fields: {
  holderName: string;
  bankName: string;
  accountNumber: string;
  swiftCode?: string;
  currency: string;
  country: string;
}): Promise<BankCoreResult<{ requestId: string }>> {
  return userFacing(async () => {
  const ctx = await portalContext();
  const res = await submitBankRequestCore(requireDb(), {
    organizationId: ctx.organizationId,
    investorId: ctx.investorId,
    actor: ctx.actor,
    fields: { ...(fields as Record<string, unknown>) },
  });
  revalidatePath("/investor-portal/profile/payout-account");
  return res;
});
}

export async function cancelPayoutAccountRequestAction(requestId: string): Promise<BankCoreResult> {
  return userFacing(async () => {
  const ctx = await portalContext();
  if (!z.string().uuid().safeParse(requestId).success) return { ok: false, error: "Invalid request." };
  const res = await cancelBankRequestCore(requireDb(), {
    organizationId: ctx.organizationId,
    investorId: ctx.investorId,
    requestId,
    actor: ctx.actor,
  });
  revalidatePath("/investor-portal/profile/payout-account");
  return res;
});
}

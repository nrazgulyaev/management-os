"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { getDb } from "@/lib/db/client";
import { auditEvents } from "@/lib/db/schema/audit";
import { payoutMethods } from "@/lib/db/schema/ownership";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requireOwnerWrite } from "@/features/owner-portal/require-owner-write";
import { getCurrentOwnerContext, getOwnerOrgId } from "@/features/owner-portal/owner-context";
import { recordAuditEvent } from "@/features/audit/services";
import { isEmailConfigured, sendEmail } from "@/features/email/email-service";
import { payoutCode } from "@/features/email/templates";
import { decryptFromStorage, encryptForStorage } from "@/features/security-baseline/crypto";
import { lockOwner, type Tx } from "@/features/owner-balance/ledger";
import {
  CODE_ACTIONS,
  CODE_TTL_SECONDS,
  MAX_CODES_PER_HOUR,
  judgeCode,
  maskEmail,
  type Challenge,
  type CodeEvent,
} from "@/features/owner-portal/payout-code-pure";
import type {
  PayoutCodeState,
  PayoutEditView,
  PayoutSaveState,
} from "@/features/owner-portal/payout-edit-types";

/**
 * Changing where an owner's money is sent, confirmed by a code from an email.
 *
 * The code goes to the address the owner SIGNS IN with. The contact email in
 * the owner's profile is not used: it can be edited from the same session, so it
 * would prove nothing. The code itself never goes back to the browser: the cookie
 * holds it encrypted with the server's key, and the attempts are counted in the
 * audit log (see judgeCode).
 *
 * payout_methods only stores routing details with the last digits; transfers
 * are made by hand.
 */

const COOKIE_NAME = "__arconique_owner_payout_chal";

const cookieOptions = (maxAge: number) => ({
  name: COOKIE_NAME,
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

function readChallenge(raw: string | undefined): Challenge | null {
  if (!raw) return null;
  try {
    return JSON.parse(decryptFromStorage(raw)) as Challenge;
  } catch {
    return null;
  }
}

/** The last hour of codes for this owner, newest first. Call with the owner locked. */
async function codeEvents(tx: Tx, ownerId: string): Promise<CodeEvent[]> {
  return tx
    .select({ action: auditEvents.action, challenge: sql<string | null>`${auditEvents.metadata} ->> 'challenge'` })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, "owner"),
        eq(auditEvents.entityId, ownerId),
        inArray(auditEvents.action, Object.values(CODE_ACTIONS)),
        sql`${auditEvents.createdAt} > now() - interval '1 hour'`,
      ),
    )
    .orderBy(desc(auditEvents.createdAt));
}

/** Pre-fill data for the edit form (last digits only). */
export async function getPayoutEditView(): Promise<PayoutEditView | null> {
  const owner = await getCurrentOwnerContext();
  if (!owner) return null;

  const db = getDb();
  if (!db) return null;

  const [row] = await db
    .select({
      methodType: payoutMethods.methodType,
      currency: payoutMethods.currency,
      accountLabel: payoutMethods.accountLabel,
      bankName: payoutMethods.bankName,
      accountLast4: payoutMethods.accountLast4,
    })
    .from(payoutMethods)
    .where(eq(payoutMethods.ownerId, owner.ownerId))
    .orderBy(desc(payoutMethods.isDefault), desc(payoutMethods.updatedAt))
    .limit(1);

  if (!row) {
    return { hasMethod: false, methodType: "bank_intl", currency: "USD", accountLabel: "", bankName: "", last4: null };
  }
  return {
    hasMethod: true,
    methodType: row.methodType === "bank_idr" || row.methodType === "wise" ? row.methodType : "bank_intl",
    currency: row.currency,
    accountLabel: row.accountLabel,
    bankName: row.bankName ?? "",
    last4: row.accountLast4,
  };
}

/** Emails a code to the address the owner signs in with. */
export async function requestPayoutEditCodeAction(): Promise<PayoutCodeState> {
  const auth = await requireOwnerWrite();
  if (!auth.ok) return { ok: false, error: auth.error };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  const [user, owner, organizationId] = await Promise.all([
    getCurrentAppUser(),
    getCurrentOwnerContext(),
    getOwnerOrgId(auth.ownerId),
  ]);
  const to = user?.email ?? "";
  if (!to.includes("@")) return { ok: false, error: "There is no email address on your sign-in. Ask your manager to add one." };
  if (!isEmailConfigured()) {
    return { ok: false, error: "The code can't be emailed at the moment. Write to your manager to change the account." };
  }

  const challenge: Challenge = {
    purpose: "payout-code",
    id: randomUUID(),
    ownerId: auth.ownerId,
    code: String(randomInt(0, 1_000_000)).padStart(6, "0"),
    expires: Math.floor(Date.now() / 1000) + CODE_TTL_SECONDS,
  };
  const failed = "The code was not sent. Try again in a minute.";
  let sealed: string;
  try {
    sealed = encryptForStorage(JSON.stringify(challenge)).ciphertext;
  } catch (e) {
    console.error("[payout-code] could not seal the code", e);
    return { ok: false, error: failed };
  }

  const allowed = await db.transaction(async (tx) => {
    await lockOwner(tx, auth.ownerId);
    const asked = (await codeEvents(tx, auth.ownerId)).filter((e) => e.action === CODE_ACTIONS.requested).length;
    if (asked >= MAX_CODES_PER_HOUR) return false;
    await recordAuditEvent(
      {
        actorUserId: auth.appUserId,
        organizationId,
        action: CODE_ACTIONS.requested,
        entityType: "owner",
        entityId: auth.ownerId,
        after: { expiresAt: challenge.expires },
        metadata: { challenge: challenge.id },
      },
      { tx },
    );
    return true;
  });
  if (!allowed) return { ok: false, error: "You have asked for too many codes. Try again in an hour." };

  const brand = organizationId ? await getOrgBranding(organizationId) : null;
  const mail = payoutCode({
    firstName: owner?.ownerName.split(" ")[0] || "there",
    code: challenge.code,
    minutes: CODE_TTL_SECONDS / 60,
    brandName: brand?.isCustom ? brand.displayName : null,
  });
  const sent = await sendEmail({ to, organizationId: organizationId ?? undefined, ...mail });
  if (!sent.ok) {
    console.error("[payout-code] email failed", sent.reason);
    return { ok: false, error: failed };
  }

  (await cookies()).set({ ...cookieOptions(CODE_TTL_SECONDS), value: sealed });
  return { ok: true, sentTo: maskEmail(to) };
}

const saveSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6 digits from the email."),
  methodType: z.enum(["bank_idr", "bank_intl", "wise"]),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/, "Enter the currency as three letters, such as USD."),
  accountLabel: z.string().trim().min(2, "Enter the name on the account.").max(120),
  bankName: z.string().trim().max(120),
  accountNumber: z.string().trim().min(4, "Enter the account number.").max(40),
});

/** Checks the code from the email and saves the owner's payout account. */
export async function updatePayoutMethodAction(formData: FormData): Promise<PayoutSaveState> {
  const auth = await requireOwnerWrite();
  if (!auth.ok) return { ok: false, error: auth.error };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };

  const parsed = saveSchema.safeParse({
    code: formData.get("code"),
    methodType: formData.get("methodType"),
    currency: formData.get("currency"),
    accountLabel: formData.get("accountLabel"),
    bankName: formData.get("bankName") ?? "",
    accountNumber: formData.get("accountNumber"),
  });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." };
  }
  const d = parsed.data;

  const store = await cookies();
  const challenge = readChallenge(store.get(COOKIE_NAME)?.value);
  const organizationId = await getOwnerOrgId(auth.ownerId);
  const details = {
    methodType: d.methodType,
    currency: d.currency.toUpperCase(),
    accountLabel: d.accountLabel,
    bankName: d.bankName || null,
    accountLast4: d.accountNumber.replace(/\s+/g, "").slice(-4),
  };

  const verdict = await db.transaction(async (tx) => {
    // One check at a time, so parallel guesses can't share an attempt.
    await lockOwner(tx, auth.ownerId);
    const result = judgeCode({
      challenge,
      ownerId: auth.ownerId,
      typed: d.code,
      nowSeconds: Math.floor(Date.now() / 1000),
      events: await codeEvents(tx, auth.ownerId),
    });
    const event = {
      actorUserId: auth.appUserId,
      organizationId,
      entityType: "owner",
      entityId: auth.ownerId,
      metadata: { challenge: challenge?.id ?? null },
    };
    if (!result.ok) {
      if (result.countsAsWrong) await recordAuditEvent({ ...event, action: CODE_ACTIONS.wrong }, { tx });
      return result;
    }

    const [existing] = await tx
      .select({ id: payoutMethods.id })
      .from(payoutMethods)
      .where(and(eq(payoutMethods.ownerId, auth.ownerId), eq(payoutMethods.isDefault, true)))
      .orderBy(desc(payoutMethods.updatedAt))
      .limit(1);
    if (existing) {
      await tx.update(payoutMethods).set({ ...details, updatedAt: new Date() }).where(eq(payoutMethods.id, existing.id));
    } else {
      await tx.insert(payoutMethods).values({ ownerId: auth.ownerId, ...details, isDefault: true });
    }
    await recordAuditEvent({ ...event, action: CODE_ACTIONS.used, after: details }, { tx });
    return result;
  });
  if (!verdict.ok) return { ok: false, error: verdict.error };

  store.set({ ...cookieOptions(0), value: "" });
  revalidatePath("/owner/preferences");
  revalidatePath("/owner/preferences/payout");
  revalidatePath("/owner/balance");
  return { ok: true };
}

import "server-only";

import { and, eq } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { ownerStatements } from "@/lib/db/schema/finance";
import { owners } from "@/lib/db/schema/ownership";
import { villas } from "@/lib/db/schema/projects";
import { formatMoneyMinor } from "@/lib/money";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { isEmailConfigured, sendEmail } from "@/features/email/email-service";
import { statementReady } from "@/features/email/templates";
import { balanceIn, isOnBalance, syncStatementToBalance } from "@/features/owner-balance/ledger";
import { AUTO_ACK_DAYS } from "@/features/owner-statements/state-machine";

export type SendOutcome = { sent: true; firstSend: boolean } | { sent: false; firstSend: boolean; reason: string };

/**
 * Emails one approved statement to the owner and, once the email has really left, marks
 * it sent and puts its net on the owner's balance. The caller checks permissions and
 * the statement's state. A repeated sending only emails again.
 */
export async function sendStatementToOwner(
  db: DB,
  input: { statementId: string; organizationId: string; to: string; actorUserId: string | null },
): Promise<SendOutcome> {
  const [row] = await db
    .select({ s: ownerStatements, ownerName: owners.displayName, villaCode: villas.unitCode })
    .from(ownerStatements)
    .innerJoin(owners, eq(owners.id, ownerStatements.ownerId))
    .leftJoin(villas, eq(villas.id, ownerStatements.villaId))
    .where(and(eq(ownerStatements.id, input.statementId), eq(ownerStatements.organizationId, input.organizationId)))
    .limit(1);
  if (!row) return { sent: false, firstSend: false, reason: "statement_not_found" };
  const { s } = row;
  const firstSend = s.sentAt == null;
  if (!isEmailConfigured()) return { sent: false, firstSend, reason: "no_api_key" };
  if (!input.to.includes("@")) return { sent: false, firstSend, reason: "no_recipient_email" };

  const now = await balanceIn(db, input.organizationId, s.ownerId, s.currency);
  const balanceMinor = now.balanceMinor + (firstSend ? s.netPayoutMinor : 0n);
  // A statement sent before balances existed is resent without one.
  const showBalance = firstSend || (await isOnBalance(db, s.id));
  const brand = await getOrgBranding(input.organizationId);
  const tpl = statementReady({
    brandName: brand.isCustom ? brand.displayName : null,
    ownerFirstName: row.ownerName.split(" ")[0] || "there",
    monthLabel: s.periodMonth
      ? new Date(s.periodMonth + "T00:00:00Z").toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" })
      : "monthly",
    villaCode: row.villaCode,
    netToOwnerUsdMinor: s.netToOwnerUsdMinor ?? 0n,
    portalUrl: "https://management.arconique.com/owner/statements",
    balance: showBalance
      ? {
          text: formatMoneyMinor(balanceMinor, s.currency),
          topUpText: balanceMinor < 0n ? formatMoneyMinor(-balanceMinor, s.currency) : null,
          url: "https://management.arconique.com/owner/balance",
        }
      : null,
  });
  try {
    const result = await sendEmail({
      to: input.to,
      organizationId: input.organizationId,
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
    });
    if (!result.ok) return { sent: false, firstSend, reason: result.reason ?? "unknown error" };
  } catch (e) {
    return { sent: false, firstSend, reason: e instanceof Error ? e.message : "send_threw" };
  }

  const sentAt = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(ownerStatements)
      .set({
        status: "sent",
        sentAt,
        sentToEmail: input.to,
        updatedAt: sentAt,
        // Only the first sending starts the owner's 14 days: a resend must not reset an
        // owner who has already viewed, acknowledged or disputed.
        ...(firstSend
          ? { ownerState: "pending", autoAckAt: new Date(sentAt.getTime() + AUTO_ACK_DAYS * 86_400_000) }
          : {}),
      })
      .where(eq(ownerStatements.id, s.id));
    await syncStatementToBalance(tx, s.id, { open: firstSend, actorUserId: input.actorUserId });
  });
  return { sent: true, firstSend };
}

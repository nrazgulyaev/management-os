import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { investors } from "@/lib/db/schema/investor-capital";
import { appUsers } from "@/lib/db/schema/identity";
import { investorBankAccountRequests } from "@/lib/db/schema/investor-bank-classification";
import { queueNotification } from "@/features/notifications/services";
import { sendDevOsEmail } from "@/lib/development/server/email";
import { maskAccount, PAYOUT_ACCOUNT_COOLING_OFF_HOURS } from "./pure";

export type BankRequestEvent = "submitted" | "approved" | "rejected";

const COPY: Record<BankRequestEvent, (acct: string) => { title: string; body: string }> = {
  submitted: (a) => ({
    title: "Payout account change requested",
    body: `A request to set the payout bank account ${a} was submitted for your investor profile. It will not be used for any payout until it is approved by our team and a ${PAYOUT_ACCOUNT_COOLING_OFF_HOURS}-hour cooling-off period has passed. If this wasn't you, contact us immediately.`,
  }),
  approved: (a) => ({
    title: "Payout account approved",
    body: `Your payout bank account ${a} was approved. For your protection it can be used for payouts only after a ${PAYOUT_ACCOUNT_COOLING_OFF_HOURS}-hour cooling-off period. If this wasn't you, contact us immediately.`,
  }),
  rejected: (a) => ({
    title: "Payout account request rejected",
    body: `Your request to set the payout bank account ${a} was rejected. Open the investor portal for details. If this wasn't you, contact us immediately.`,
  }),
};

/**
 * Best-effort email + in-app notification to the investor (and, on submit, an
 * in-app alert to GP roles). Never throws; account numbers are never included —
 * only the masked last 4.
 */
export async function notifyBankRequestEvent(input: {
  organizationId: string;
  investorId: string;
  requestId: string;
  event: BankRequestEvent;
}): Promise<void> {
  try {
    const db = getDb();
    if (!db) return;
    const [req] = await db
      .select({ last4: investorBankAccountRequests.accountLast4 })
      .from(investorBankAccountRequests)
      .where(and(eq(investorBankAccountRequests.id, input.requestId), eq(investorBankAccountRequests.organizationId, input.organizationId)))
      .limit(1);
    const [inv] = await db
      .select({ contactEmail: investors.contactEmail, legalName: investors.legalName, investorCode: investors.investorCode })
      .from(investors)
      .where(and(eq(investors.id, input.investorId), eq(investors.organizationId, input.organizationId)))
      .limit(1);
    if (!req || !inv) return;
    const users = await db
      .select({ id: appUsers.id, email: appUsers.email })
      .from(appUsers)
      .where(and(eq(appUsers.investorId, input.investorId), eq(appUsers.organizationId, input.organizationId)));
    const acct = maskAccount(req.last4);
    const copy = COPY[input.event](acct);
    const emails = Array.from(new Set([inv.contactEmail, ...users.map((u) => u.email)].filter((e): e is string => !!e)));

    for (const u of users) {
      await queueNotification({
        recipientType: "internal_user",
        recipientId: u.id,
        organizationId: input.organizationId,
        channel: "in_app",
        templateKey: `investor_bank_${input.event}`,
        title: copy.title,
        body: copy.body,
        priority: "high",
        payload: { href: "/investor-portal/profile/payout-account", requestId: input.requestId },
        dedupeKey: `investor-bank:${input.requestId}:${input.event}:${u.id}`,
      });
    }
    for (const to of emails) {
      await sendDevOsEmail({
        to,
        subject: copy.title,
        bodyText: `${copy.body}\n\nInvestor: ${inv.legalName} (${inv.investorCode})`,
        bodyHtml: `<p>${copy.body}</p><p>Investor: ${inv.legalName} (${inv.investorCode})</p>`,
        metadata: {
          triggerEntityType: "investor_bank_account_request",
          triggerEntityId: input.requestId,
          templateName: `investor_bank_${input.event}`,
          organizationId: input.organizationId,
        },
      });
    }
    if (input.event === "submitted") {
      for (const role of ["director", "finance_manager"]) {
        await queueNotification({
          recipientType: "role",
          organizationId: input.organizationId,
          channel: "in_app",
          templateKey: "investor_bank_review",
          title: "Investor payout account awaiting approval",
          body: `${inv.legalName} (${inv.investorCode}) submitted a new payout bank account ${acct}.`,
          priority: "high",
          payload: { recipientRole: role, href: `/development-os/investors/${inv.investorCode}/bank-classification`, requestId: input.requestId },
          dedupeKey: `investor-bank-review:${input.requestId}:${role}`,
        });
      }
    }
  } catch {
    // best-effort: a notification failure must never undo the audited decision
  }
}

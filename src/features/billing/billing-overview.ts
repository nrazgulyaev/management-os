import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { billingInvoices, orgSubscriptions } from "@/lib/db/schema/subscriptions";

export interface BillingOverview {
  planCode: string;
  billingCycle: string;
  status: string;
  isInternalComp: boolean;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  pastDueSince: Date | null;
  gracePeriodEndsAt: Date | null;
  hasStripeCustomer: boolean;
}

export interface InvoiceRow {
  id: string;
  number: string | null;
  status: string;
  currency: string;
  amountDueMinor: bigint;
  amountPaidMinor: bigint;
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  invoiceCreatedAt: Date | null;
}

/** Org-scoped read of the current subscription + invoices mirrored from Stripe webhooks. */
export async function getBillingOverview(
  organizationId: string,
): Promise<{ sub: BillingOverview | null; invoices: InvoiceRow[] }> {
  const db = getDb();
  if (!db) return { sub: null, invoices: [] };
  const [s] = await db
    .select()
    .from(orgSubscriptions)
    .where(eq(orgSubscriptions.organizationId, organizationId))
    .orderBy(desc(orgSubscriptions.createdAt))
    .limit(1);
  const invoices = await db
    .select({
      id: billingInvoices.id,
      number: billingInvoices.number,
      status: billingInvoices.status,
      currency: billingInvoices.currency,
      amountDueMinor: billingInvoices.amountDueMinor,
      amountPaidMinor: billingInvoices.amountPaidMinor,
      hostedInvoiceUrl: billingInvoices.hostedInvoiceUrl,
      invoicePdfUrl: billingInvoices.invoicePdfUrl,
      periodStart: billingInvoices.periodStart,
      periodEnd: billingInvoices.periodEnd,
      invoiceCreatedAt: billingInvoices.invoiceCreatedAt,
    })
    .from(billingInvoices)
    .where(and(eq(billingInvoices.organizationId, organizationId)))
    .orderBy(desc(billingInvoices.invoiceCreatedAt))
    .limit(50);
  return {
    sub: s
      ? {
          planCode: s.planCode,
          billingCycle: s.billingCycle,
          status: s.status,
          isInternalComp: s.isInternalComp,
          trialEndsAt: s.trialEndsAt,
          currentPeriodEndsAt: s.currentPeriodEndsAt,
          pastDueSince: s.pastDueSince,
          gracePeriodEndsAt: s.gracePeriodEndsAt,
          hasStripeCustomer: Boolean(s.stripeCustomerId),
        }
      : null,
    invoices,
  };
}

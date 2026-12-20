import type { Metadata } from "next";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { TableEmpty } from "@/components/ui/table-empty";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getBillingOverview } from "@/features/billing/billing-overview";
import { DUNNING_SUSPEND_DAY } from "@/lib/billing/lifecycle-pure";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Billing" };
export const dynamic = "force-dynamic";

const BILLING_ROLES = new Set(["super_admin", "director", "finance_manager"]);

const STATUS_TONE: Record<string, "ok" | "warn" | "danger" | "info" | "soft"> = {
  active: "ok",
  trial: "info",
  grace: "warn",
  suspended: "danger",
  cancelling: "warn",
  cancelled: "danger",
};

function money(minor: bigint, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(
    Number(minor) / 100,
  );
}

export default async function BillingPage() {
  const ctx = await requireInternalUser();
  const orgId = await requireOrgId();
  if (!ctx.roles.some((r) => BILLING_ROLES.has(r))) {
    return (
      <div className="flex flex-col gap-6">
        <div className="page-header"><div className="left"><h1>Billing</h1></div></div>
        <Card><p className="text-[13px] text-ink-2">Billing is visible to company admins and finance managers.</p></Card>
      </div>
    );
  }

  const { sub, invoices } = await getBillingOverview(orgId);
  const pastDue = sub?.status === "grace" && sub.pastDueSince !== null;
  const nextDate = sub?.status === "trial" ? sub.trialEndsAt : sub?.currentPeriodEndsAt;
  const nextLabel = sub?.status === "trial" ? "Trial ends" : sub?.status === "cancelling" ? "Access ends" : "Next renewal";

  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="left">
          <div className="crumb">Settings · Billing</div>
          <h1>Billing</h1>
        </div>
        <div className="right flex gap-2">
          {sub?.hasStripeCustomer ? (
            <a href="/api/billing/portal" className="btn">Manage payment method</a>
          ) : null}
          <Link href="/dashboard/billing/upgrade" className="btn">Change plan</Link>
        </div>
      </div>

      {pastDue && sub?.pastDueSince ? (
        <div role="alert" className="card" style={{ borderColor: "var(--danger, #c0392b)" }}>
          <strong>Payment failed.</strong> Update your payment method to avoid interruption. Access is
          suspended {DUNNING_SUSPEND_DAY} days after the first failed payment (since{" "}
          {formatDate(sub.pastDueSince, "short")}).
        </div>
      ) : null}

      <Card>
        {!sub ? (
          <p className="text-[13px] text-ink-2">No subscription on this company yet. Choose a plan to get started.</p>
        ) : (
          <dl className="grid grid-cols-2 md:grid-cols-4 gap-4 text-[13px]">
            <div><dt className="label">Plan</dt><dd className="row-title">{sub.planCode}{sub.isInternalComp ? " (complimentary)" : ""}</dd></div>
            <div><dt className="label">Billing cycle</dt><dd>{sub.billingCycle}</dd></div>
            <div>
              <dt className="label">Status</dt>
              <dd><HandoffBadge tone={STATUS_TONE[sub.status] ?? "soft"}>{pastDue ? "past due" : sub.status}</HandoffBadge></dd>
            </div>
            <div>
              <dt className="label">{nextLabel}</dt>
              <dd>{nextDate ? formatDate(nextDate, "short") : "—"}</dd>
            </div>
          </dl>
        )}
      </Card>

      <Card padding="none" overflowHidden>
        <div className="px-5 pt-[18px] pb-2">
          <h3>Invoice history</h3>
          <p className="text-[12px] text-ink-3">
            Recorded from Stripe billing events. Invoices issued before billing events were connected
            are not listed here.
          </p>
        </div>
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Invoice</th>
              <th scope="col">Date</th>
              <th scope="col">Period</th>
              <th scope="col">Amount</th>
              <th scope="col">Status</th>
              <th scope="col"><span className="sr-only">Links</span></th>
            </tr>
          </thead>
          <tbody>
            {invoices.length === 0 ? (
              <TableEmpty colSpan={6}>No invoices recorded yet.</TableEmpty>
            ) : (
              invoices.map((i) => (
                <tr key={i.id}>
                  <td className="row-title">{i.number ?? "—"}</td>
                  <td>{i.invoiceCreatedAt ? formatDate(i.invoiceCreatedAt, "short") : "—"}</td>
                  <td className="text-ink-3 text-[12px]">
                    {i.periodStart && i.periodEnd
                      ? `${formatDate(i.periodStart, "short")} – ${formatDate(i.periodEnd, "short")}`
                      : "—"}
                  </td>
                  <td className="num">{money(i.status === "paid" ? i.amountPaidMinor : i.amountDueMinor, i.currency)}</td>
                  <td>
                    <HandoffBadge tone={i.status === "paid" ? "ok" : i.status === "open" ? "warn" : "soft"}>
                      {i.status}
                    </HandoffBadge>
                  </td>
                  <td className="text-right">
                    {i.hostedInvoiceUrl ? (
                      <a href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">View</a>
                    ) : null}
                    {i.invoicePdfUrl ? (
                      <a href={i.invoicePdfUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4 ml-3">PDF</a>
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

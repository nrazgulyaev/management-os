import { eq } from "drizzle-orm";
import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { SettingsRowActions } from "@/components/dashboard/settings/settings-row-actions";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { EventRows } from "@/components/payments/event-rows";
import { ACCOUNT_STATE, provider } from "@/components/payments/words";
import { requireOrgId } from "@/features/auth/require-org";
import { getDepositMetrics, listPaymentProviderAccounts, listPaymentWebhookEvents } from "@/features/direct-booking/deposits";
import { requireCabinetAccess } from "@/features/keystone/access";
import { getDb } from "@/lib/db/client";
import { paymentProcessorConnections } from "@/lib/db/schema/payment-processors";
import { safeQuery } from "@/lib/development/safe-query";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Payments" };
export const dynamic = "force-dynamic";

export default async function PaymentsPage() {
  const { allowed } = await requireCabinetAccess("finance");
  if (!allowed) return <CabinetGate cabinet="Payments" />;
  const organizationId = await requireOrgId();
  const db = getDb();
  const [m, accounts, older, events] = await Promise.all([
    getDepositMetrics(organizationId),
    safeQuery(
      "payments.connections",
      db
        ? db
            .select({
              id: paymentProcessorConnections.id,
              provider: paymentProcessorConnections.provider,
              name: paymentProcessorConnections.accountName,
              externalId: paymentProcessorConnections.externalAccountId,
              mode: paymentProcessorConnections.mode,
              status: paymentProcessorConnections.status,
              payments: paymentProcessorConnections.totalPaymentsProcessed,
              lastEventAt: paymentProcessorConnections.lastEventAt,
            })
            .from(paymentProcessorConnections)
            .where(eq(paymentProcessorConnections.organizationId, organizationId))
        : Promise.resolve([]),
      [],
    ),
    safeQuery("payments.listProviderAccounts", listPaymentProviderAccounts(organizationId), []),
    safeQuery("payments.listWebhookEvents", listPaymentWebhookEvents({ limit: 8, organizationId }), []),
  ]);
  const [first, ...others] = m.collected;
  const paid = m.paid + m.manuallyMarkedPaid;
  const add = (
    <Link href="/dashboard/payments/providers/new" className="btn btn-primary">
      Connect an account
    </Link>
  );

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance", label: "Finance" }} title="Payments" lead="Prepayments of guests, and the accounts that take money online." actions={accounts.length > 0 && add} />
      <DbStatusNotice />
      <FigureStrip
        lead={{
          label: "Prepayments received",
          value: first ? formatMoneyMinor(first.minor, first.currency) : "Nothing yet",
          sub: others.length ? `and ${others.map((c) => formatMoneyMinor(c.minor, c.currency)).join(", ")}` : first ? "without the money given back" : "the first one appears here",
        }}
        rest={[
          { label: "Paid", value: paid, sub: m.manuallyMarkedPaid ? `${m.manuallyMarkedPaid} marked by hand` : paid === 1 ? "prepayment" : "prepayments" },
          { label: "Waiting for the guest", value: m.pending, tone: m.pending ? "warn" : undefined },
          { label: "Did not work or ran out", value: m.failed, tone: m.failed ? "danger" : undefined },
        ]}
      />
      {accounts.length + older.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="No account takes money online" actions={add}>
          Connect Xendit or Stripe, and guests can pay by card or by a local wallet. Until then, mark payments by hand in the booking.
        </WorkEmpty>
      ) : (
        <WorkCard title="Accounts" count={accounts.length + older.length}>
          <ul className="stays launch">
            {accounts.map((c) => {
              const state = ACCOUNT_STATE[c.status] ?? ACCOUNT_STATE.pending!;
              return (
                <li key={c.id}>
                  <div className="who">
                    <Link href={`/dashboard/payments/providers/${c.id}`}>{provider(c.provider)}</Link>
                    <small>{c.name ?? c.externalId}</small>
                  </div>
                  <div className="said">
                    {c.mode === "live" ? "Real money" : "Test payments only"}
                    <small>{c.lastEventAt ? `${c.payments} ${c.payments === 1 ? "payment" : "payments"}, the last news ${moment(c.lastEventAt.toISOString())}` : "No payments yet"}</small>
                  </div>
                  <StateDot tone={state.tone}>{state.label}</StateDot>
                  <div className="acts">
                    <SettingsRowActions kind="payment_connection" row={{ id: c.id, displayName: c.name ?? provider(c.provider), detailHref: `/dashboard/payments/providers/${c.id}`, values: {} }} />
                  </div>
                </li>
              );
            })}
            {older.map((p) => {
              const state = ACCOUNT_STATE[p.status] ?? ACCOUNT_STATE.pending!;
              return (
                <li key={p.id}>
                  <div className="who">
                    <b>{p.displayName}</b>
                    <small>{provider(p.providerKey)}</small>
                  </div>
                  <div className="said">
                    {p.mode === "live" ? "Real money" : "Test payments only"}
                    <small>{["Old way of connecting", p.supportedCurrencies?.join(", ")].filter(Boolean).join(", ")}</small>
                  </div>
                  <StateDot tone={state.tone}>{state.label}</StateDot>
                  <div className="acts" />
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
      {events.length > 0 && (
        <WorkCard
          title="Last news from the accounts"
          aside={
            <Link className="btn btn-ghost" href="/dashboard/payments/webhooks">
              All news
            </Link>
          }
        >
          <EventRows events={events} />
        </WorkCard>
      )}
      <WorkLinks
        label="Next to it"
        links={[
          { href: "/dashboard/direct-bookings/deposits", label: "Prepayments one by one" },
          { href: "/dashboard/finance", label: "Finance" },
        ]}
      />
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { BillingHead } from "@/components/billing/billing-head";
import { invoiceState, PLAN, STATUS } from "@/components/billing/words";
import { DateTile, FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { Forbidden } from "@/components/ui/state";
import { hasPermission, requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getBillingOverview } from "@/features/billing/billing-overview";
import { DUNNING_SUSPEND_DAY } from "@/lib/billing/lifecycle-pure";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata: Metadata = { title: "Subscription" };
export const dynamic = "force-dynamic";

const day = (d: Date | null) => (d ? stayDay(baliDate(d)) : null);

export default async function BillingPage() {
  const ctx = await requireInternalUser();
  const orgId = await requireOrgId();
  if (!hasPermission(ctx, "billing.read")) {
    return <Forbidden title="Only for admins and finance" reason="Ask an admin of your company about the subscription." homeHref="/dashboard" homeLabel="Home" />;
  }
  const { sub, invoices } = await getBillingOverview(orgId);
  const late = sub?.status === "grace" && sub.pastDueSince !== null;
  const until = sub?.status === "trial" ? sub.trialEndsAt : (sub?.currentPeriodEndsAt ?? null);
  const paid = invoices.filter((i) => i.status === "paid");
  const last = paid[0];
  const cur = last?.currency.toUpperCase() ?? "USD";

  return (
    <div className="work">
      <BillingHead
        current="Subscription"
        title="Your subscription"
        lead="What your company pays for Arconique, and every bill."
        actions={
          <>
            {sub?.hasStripeCustomer && (
              <a href="/api/billing/portal" className="btn btn-ghost">
                Change the card
              </a>
            )}
            <Link href="/dashboard/billing/upgrade" className="btn btn-primary">
              Change the plan
            </Link>
          </>
        }
      />
      {late && sub?.pastDueSince && (
        <WorkCard title="The last payment did not go through">
          <p className="case-text" role="alert">
            {`Update your card. We stop the work ${DUNNING_SUSPEND_DAY} days after the first payment that failed, which was on ${day(sub.pastDueSince)}.`}
          </p>
        </WorkCard>
      )}
      {!sub ? (
        <WorkEmpty photo="villa-hillside" title="No subscription yet" actions={<Link href="/dashboard/billing/upgrade" className="btn btn-primary">See the plans</Link>}>
          Choose a plan, and your bills appear here.
        </WorkEmpty>
      ) : (
        <FigureStrip
          lead={{ label: "Plan", value: PLAN[sub.planCode] ?? sub.planCode, sub: sub.isInternalComp ? "Free for you, nothing is billed" : sub.billingCycle === "annual" ? "Paid once a year" : "Paid every month" }}
          rest={[
            { label: "State", value: (STATUS[sub.status] ?? STATUS.active!).label, tone: (STATUS[sub.status] ?? STATUS.active!).tone },
            { label: sub.status === "trial" ? "Trial ends" : sub.status === "cancelling" ? "Works until" : "Next payment", value: day(until) ?? "None", sub: until ? undefined : "no date is set" },
            { label: "Last bill", value: last ? formatMoneyMinor(last.amountPaidMinor, cur) : "None", sub: last ? `paid, ${day(last.invoiceCreatedAt)}` : "nothing was billed" },
          ]}
        />
      )}
      {(sub || invoices.length > 0) && (
        <WorkCard title="Bills" count={invoices.length || undefined}>
          {invoices.length === 0 ? (
            <p className="case-none">No bills yet. Each payment adds one.</p>
          ) : (
            <ul className="stays alarms papers">
              {invoices.map((i) => {
                const s = invoiceState(i);
                return (
                  <li key={i.id}>
                    {i.invoiceCreatedAt ? <DateTile iso={baliDate(i.invoiceCreatedAt)} /> : <span className="desk-date" aria-hidden />}
                    <div className="who">
                      <b>{formatMoneyMinor(i.amountDueMinor, i.currency.toUpperCase())}</b>
                      <small>{i.number ? `Bill ${i.number}` : "Without a number"}</small>
                    </div>
                    <div className="said">{i.periodStart && i.periodEnd ? `For ${day(i.periodStart)} to ${day(i.periodEnd)}` : ""}</div>
                    <StateDot tone={s.tone}>{s.label}</StateDot>
                    <div className="acts">
                      {i.hostedInvoiceUrl && (
                        <a className="btn btn-sm btn-ghost" href={i.hostedInvoiceUrl} target="_blank" rel="noopener noreferrer">
                          Open
                        </a>
                      )}
                      {i.invoicePdfUrl && (
                        <a className="btn btn-sm btn-ghost" href={i.invoicePdfUrl} target="_blank" rel="noopener noreferrer">
                          PDF
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}

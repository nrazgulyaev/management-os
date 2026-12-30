import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { EventRows } from "@/components/payments/event-rows";
import { requireOrgId } from "@/features/auth/require-org";
import { listPaymentWebhookEvents } from "@/features/direct-booking/deposits";

export const metadata = { title: "News from payment accounts" };
export const dynamic = "force-dynamic";

const LIMIT = 200;

export default async function PaymentNewsPage() {
  const events = await listPaymentWebhookEvents({ limit: LIMIT, organizationId: await requireOrgId() });
  const bad = events.filter((e) => e.status === "failed");
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/payments", label: "Payments" }} title="News from payment accounts" lead="Each time a guest pays, the account tells us here. The same news never counts twice." />
      {events.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="No news yet">
          After you connect Xendit or Stripe, every payment and every refund appears here. Payments marked by hand do not.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Worked out", value: `${events.length - bad.length} of ${events.length}`, share: (events.length - bad.length) / events.length, sub: events.length === LIMIT ? `the last ${LIMIT}` : "all news so far" }}
            rest={[
              { label: "Changed a payment", value: events.filter((e) => e.status === "processed").length },
              { label: "Did not work", value: bad.length, sub: bad.length ? "look at them below" : "none", tone: bad.length ? "danger" : undefined },
            ]}
          />
          {bad.length > 0 && (
            <WorkCard title="Did not work" count={bad.length}>
              <EventRows events={bad} />
            </WorkCard>
          )}
          <WorkCard title={bad.length ? "The rest" : "All news"} count={events.length < LIMIT ? events.length - bad.length : undefined}>
            <EventRows events={events.filter((e) => e.status !== "failed")} />
          </WorkCard>
        </>
      )}
    </div>
  );
}

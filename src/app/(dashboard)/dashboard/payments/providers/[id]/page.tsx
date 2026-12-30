import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { CopyFieldButton } from "@/components/villas/copy-field-button";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import { PaymentConnectionActions } from "@/components/payments/connection-actions-buttons";
import { ACCOUNT_STATE, provider } from "@/components/payments/words";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb } from "@/lib/db/client";
import { paymentProcessorConnections } from "@/lib/db/schema/payment-processors";
import { formatMoneyMinor } from "@/lib/money";
import { linkOrigin } from "@/lib/platform-hosts";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Payment account" };
export const dynamic = "force-dynamic";

export default async function PaymentAccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const db = getDb();
  if (!db) notFound();
  // Only an account of this company: an id from another one is not found.
  const orgId = await requireOrgId();
  const [conn] = await db
    .select()
    .from(paymentProcessorConnections)
    .where(and(eq(paymentProcessorConnections.id, id), eq(paymentProcessorConnections.organizationId, orgId)))
    .limit(1);
  if (!conn) notFound();

  const state = ACCOUNT_STATE[conn.status] ?? ACCOUNT_STATE.pending!;
  const name = provider(conn.provider);
  // Xendit has its own address; the others share one shape.
  const path = conn.provider === "xendit" ? "/api/webhooks/xendit" : `/api/webhooks/payments/${conn.provider}`;
  const address = `${linkOrigin("management")}${path}`;
  const currency = conn.provider === "xendit" ? "IDR" : conn.supportedCurrencies.length === 1 ? conn.supportedCurrencies[0]! : null;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/payments", label: "Payments" }} title={conn.accountName ?? name} lead={`${name}, ${conn.mode === "live" ? "real money" : "test payments only"}.`} actions={<PaymentConnectionActions connectionId={conn.id} status={conn.status} />} />
      <FigureStrip
        lead={{ label: "Payments", value: conn.totalPaymentsProcessed, sub: conn.lastEventAt ? `the last news ${moment(conn.lastEventAt.toISOString())}` : "none yet" }}
        rest={[
          { label: "The account", value: state.label, tone: state.tone === "danger" ? "danger" : undefined },
          ...(currency && conn.totalPaymentsProcessed > 0 ? [{ label: "Money received", value: formatMoneyMinor(conn.totalVolumeMinor, currency) }] : []),
          { label: "Connected", value: conn.connectedAt ? stayDay(baliDate(conn.connectedAt)) : "Not yet", sub: `Number ${conn.externalAccountId}` },
        ]}
      />
      {conn.provider !== "manual" && (
        <WorkCard title="Tell the account where to write" note="Without this step we do not learn that a guest has paid">
          <ul className="stays launch">
            <li>
              <div className="who">
                <b>Our address</b>
              </div>
              <div className="said">
                {address}
                <small>{conn.provider === "xendit" ? "In Xendit: Settings, Developers, Webhooks, Invoices." : `Paste it on the ${name} site, where it asks for a webhook address.`}</small>
              </div>
              <StateDot tone={conn.lastEventAt ? "ok" : "warn"}>{conn.lastEventAt ? "News comes" : "No news yet"}</StateDot>
              <div className="acts">
                <CopyFieldButton label="the address" value={address} />
              </div>
            </li>
          </ul>
        </WorkCard>
      )}
    </div>
  );
}

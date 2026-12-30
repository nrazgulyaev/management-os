import { humanize } from "@/lib/display";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import {
  getOwnerStatementById,
  getStatementPeriodById,
  listStatementLines,
} from "@/features/finance/services";
import { StatementWorkflowButtons } from "@/components/finance/statement-workflow-buttons";
import { StatementStatusButtons } from "@/components/finance/statement-status-buttons";
import { resolveDisputeAndReissue } from "@/features/finance/statement-actions";
import {
  listStatementAnomalies,
  type StatementAnomalyView,
} from "@/features/finance/statement-anomaly-detector";
import { runStatementAnomalyScanAction } from "@/features/finance/statement-anomaly-actions";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { requireOrgId } from "@/features/auth/require-org";
import { loadPayoutBlockerInput } from "@/features/finance/payout-blockers-queries";
import { explainPayoutBlockers } from "@/features/finance/payout-blockers-pure";
import { isOnBalance } from "@/features/owner-balance/ledger";
import { getDb } from "@/lib/db/client";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { StatementSheet } from "@/components/finance/statement-sheet";
import { OWNER_ANSWER, STATEMENT_STATE } from "@/components/finance/statement-words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";
import { PayoutBlockersPanel } from "@/components/finance/payout-blockers-panel";

export const metadata = { title: "Owner statement" };
export const dynamic = "force-dynamic";

/** Human-readable one-liner for an anomaly flag. */
function describeAnomaly(a: StatementAnomalyView): string {
  const p = a.payload;
  switch (a.kind) {
    case "one_off_charge":
      return `Large ${String(p.lineType ?? "charge")}: “${String(p.description ?? p.category ?? "line")}” is ${String(p.pctOfGross ?? "?")}% of the income.`;
    case "tax_anomaly":
      return `Tax is ${String(p.pctOfGross ?? "?")}% of the income, which is unusually high.`;
    case "supplier_cost_spike":
      return `Supplier costs are much higher than usual.`;
    case "occupancy_drop":
      return `Far fewer nights were booked than usual.`;
    case "channel_mix_shift":
      return `Bookings came from other platforms than usual.`;
    case "other":
      return p.reason === "negative_net_payout"
        ? `The result is below zero: the owner owes money for this month.`
        : p.reason === "zero_revenue_with_deductions"
          ? `There are costs but no income. A booking may be missing.`
          : `Something looks unusual, please check the lines.`;
    default:
      return `Something looks unusual, please check the lines.`;
  }
}

export default async function StatementDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const statement = await getOwnerStatementById(id);
  if (!statement) notFound();
  const lines = await listStatementLines(id);
  const period = await getStatementPeriodById(statement.periodId);
  const anomalies = await listStatementAnomalies(id);
  const openAnomalies = anomalies.filter((a) => !a.resolvedAt);
  const blockerInput = await loadPayoutBlockerInput(await requireOrgId(), id);
  const blockers = blockerInput ? explainPayoutBlockers(blockerInput) : null;

  // Once the net is on the owner's balance, it is paid by a withdrawal, not by the statement.
  const db = getDb();
  const onBalance = db ? await isOnBalance(db, id) : false;

  const transitions: { next: "issued" | "approved" | "paid" | "voided" | "draft"; label: string }[] =
    statement.status === "draft"
      ? [{ next: "issued", label: "Issue" }]
      : statement.status === "issued"
        ? [
            { next: "approved", label: "Approve" },
            { next: "voided", label: "Cancel statement" },
          ]
        : statement.status === "approved" || (statement.status as string) === "sent"
          ? [...(onBalance ? [] : [{ next: "paid" as const, label: "Mark paid" }]), { next: "voided", label: "Cancel statement" }]
          : [];

  const periodLocked = period?.status === "closed" || period?.status === "locked";
  const state = STATEMENT_STATE[statement.status] ?? { tone: "quiet" as const, words: String(humanize(statement.status)) };
  const photos: Record<string, string> = statement.villaId ? await getVillaHeroUrls([statement.villaId]).catch(() => ({})) : {};
  const photo = statement.villaId ? photos[statement.villaId] : undefined;
  const money = (v: bigint) => formatMoneyMinor(v, statement.currency);
  const place = statement.villaCode ?? statement.projectName ?? "All villas";
  const kept = statement.grossRevenueMinor > 0n ? Number((statement.netPayoutMinor * 100n) / statement.grossRevenueMinor) : null;

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Breadcrumb">
        <Link href="/dashboard/finance/statements">Owner statements</Link>
        <span>{statement.statementCode}</span>
      </nav>

      <section className="case">
        <Link
          className="shot"
          href={statement.villaId ? `/dashboard/villas/${statement.villaId}` : `/dashboard/owners/${statement.ownerId}`}
          style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}
        >
          <span className="glass">
            <b>{place}</b>
            {statement.periodLabel}
          </span>
        </Link>
        <div className="body">
          <div className="top">
            <div>
              <h1>{statement.ownerName}</h1>
              <p>
                <StateDot tone={state.tone}>{state.words}</StateDot>
                <span>{OWNER_ANSWER[statement.ownerState] ?? ""}</span>
              </p>
            </div>
            <div className="sum">
              <b>{money(statement.netPayoutMinor)}</b>
              <span data-due={statement.netPayoutMinor < 0n || undefined}>
                {statement.netPayoutMinor < 0n ? "The owner owes this" : `For the owner, ${statement.periodLabel}`}
              </span>
            </div>
          </div>

          <dl className="case-facts">
            <div>
              <dt>Earned</dt>
              <dd>{money(statement.grossRevenueMinor)}</dd>
            </div>
            <div>
              <dt>Owner keeps</dt>
              <dd>{kept === null ? "No income" : `${kept}% of the income`}</dd>
            </div>
            <div>
              <dt>Dates</dt>
              <dd>{stayDay(statement.periodStart)} to {stayDay(statement.periodEnd)}</dd>
            </div>
            {statement.occupancyRate !== null && (
              <div>
                <dt>Nights booked</dt>
                <dd>{Math.round(statement.occupancyRate * 100)}%</dd>
              </div>
            )}
            {statement.adrMinor !== null && (
              <div>
                <dt>Average night</dt>
                <dd>{money(statement.adrMinor)}</dd>
              </div>
            )}
          </dl>

          <div className="acts">
            {statement.ownerState === "disputed" && (
              <form
                className="contents"
                action={async () => {
                  "use server";
                  const res = await resolveDisputeAndReissue(id);
                  if (res.ok && res.newStatementId) {
                    redirect(`/dashboard/finance/statements/${res.newStatementId}`);
                  }
                }}
              >
                <button type="submit" className="btn btn-sm">Settle the dispute and reissue</button>
              </form>
            )}
            <StatementStatusButtons statementId={id} transitions={transitions} />
            <StatementWorkflowButtons statementId={id} status={statement.status} />
            <a className="btn btn-sm" href={`/dashboard/finance/statements/${id}/pdf`} target="_blank" rel="noopener noreferrer">
              PDF
            </a>
            <Link className="btn btn-sm" href={`/dashboard/finance/transparency/statements/${id}`}>
              What the owner sees
            </Link>
            <form
              className="contents"
              action={async () => {
                "use server";
                await runStatementAnomalyScanAction(id);
              }}
            >
              <button type="submit" className="btn btn-sm">Look for oddities</button>
            </form>
          </div>
        </div>
      </section>

      <div className="case-cols">
        <main>
          {openAnomalies.length > 0 && (
            <WorkCard title="Worth checking" count={openAnomalies.length} note="Look at these before you approve.">
              <ul className="todo">
                {openAnomalies.map((a) => (
                  <li key={a.id} data-tone={a.severity === "critical" ? "danger" : "warn"}>
                    <p>{describeAnomaly(a)}</p>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
          <StatementSheet statement={statement} lines={lines} />
        </main>
        <div className="case-rail">
          {!onBalance && blockers && <PayoutBlockersPanel result={blockers} />}
          <aside className="case-side">
            <section>
              <h2>Owner</h2>
              <b><Link href={`/dashboard/owners/${statement.ownerId}`}>{statement.ownerName}</Link></b>
              <p>{onBalance ? "This money is already on the owner’s balance." : "The money goes to the balance when the statement is sent."}</p>
              <p className="ways">
                <Link href={`/dashboard/finance/balances/${statement.ownerId}`}>Open the balance</Link>
              </p>
            </section>
            <section>
              <h2>Month</h2>
              <b>{statement.periodLabel}</b>
              <p>
                {periodLocked
                  ? "Closed. Its bookings and expenses can no longer be changed, so a correction needs a new statement."
                  : "Still open: bookings and expenses can change."}
              </p>
            </section>
            <section>
              <h2>Where it comes from</h2>
              <p>Every line is tied to a booking, a fee or an expense.</p>
              <p className="ways"><Link href="/dashboard/audit">History of changes</Link></p>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}

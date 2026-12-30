import Link from "next/link";
import { DateTile, FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { AddWaitingSupplies, TrySupplyAgain } from "@/components/finance/material-bridge-actions";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listUsedSupplies, type UsedSupply } from "@/features/finance/material-usage-bridge";
import { NO_PRICE } from "@/features/finance/material-usage-bridge-pure";
import { monthName } from "@/features/finance/month-pure";
import { showTotals } from "@/features/finance/totals";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Supplies used on jobs" };
export const dynamic = "force-dynamic";

const SHOWN = 30;
const total = (rows: UsedSupply[]) => showTotals(rows.flatMap((r) => (r.amountMinor !== null && r.currency ? [{ amountMinor: r.amountMinor, currency: r.currency }] : [])));

function why(r: UsedSupply): React.ReactNode {
  if (r.status === "skipped_locked_period") return "The month of the job is closed.";
  if (r.reason !== NO_PRICE && r.reason) return `${r.reason}.`;
  return (
    <>
      The item has no price. <Link href={`/dashboard/inventory/items/${r.itemId}`}>Add the price</Link>
    </>
  );
}

function Rows({ rows, act }: { rows: UsedSupply[]; act?: boolean }) {
  return (
    <ul className="stays costs kept" data-why={act || undefined}>
      {rows.map((r) => (
        <li key={r.usageId}>
          <DateTile iso={r.day} />
          <div className="who">
            <Link href={`/dashboard/operations/tasks/${r.taskId}`}>{r.itemName}</Link>
            <small>
              {r.quantity} {r.unit}, {r.taskTitle}
            </small>
          </div>
          <span className="said">{act ? why(r) : (r.place ?? "")}</span>
          <span className="sum">{r.amountMinor !== null && r.currency ? formatMoneyMinor(r.amountMinor, r.currency) : "No price"}</span>
          {act && (
            <span className="do">
              <TrySupplyAgain usageId={r.usageId} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function SuppliesUsedPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const [{ all }, rows, me] = await Promise.all([searchParams, listUsedSupplies(), getCurrentUserContext()]);
  const canAdd = hasPermission(me, "finance.bridge_material_usage");
  const month = baliDate().slice(0, 7);
  const of = (...s: UsedSupply["status"][]) => rows.filter((r) => s.includes(r.status));
  const waiting = of("pending");
  const stuck = of("failed", "skipped_locked_period");
  const added = of("created");
  const ours = of("skipped_not_chargeable", "reversed");
  const now = added.filter((r) => r.day.startsWith(month));
  const shown = all ? added : added.slice(0, SHOWN);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Supplies used on jobs"
        lead="What staff takes from stock for a villa becomes a cost of that villa. For common areas it goes into the service charge."
      />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nothing was taken from stock yet">
          When a cleaner or a technician notes on a job what they used, it appears here and goes into the costs.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: `Added to costs in ${monthName(month)}`, value: now.length > 0 ? total(now) : "Nothing", sub: now.length === 1 ? "1 record" : `${now.length} records` }}
            rest={[
              { label: "Waiting", value: waiting.length, sub: waiting.length > 0 ? total(waiting) : "All added", tone: waiting.length > 0 ? "warn" : undefined },
              { label: "Need you", value: stuck.length, sub: stuck.length > 0 ? "Not added, see why below" : "Nothing is stuck", tone: stuck.length > 0 ? "danger" : undefined },
            ]}
          />
          {stuck.length > 0 && (
            <WorkCard title="Not added" count={stuck.length}>
              <Rows rows={stuck} act={canAdd} />
            </WorkCard>
          )}
          {waiting.length > 0 && (
            <WorkCard title="Waiting" count={waiting.length} note="They are added by themselves every three hours." aside={canAdd && <AddWaitingSupplies />}>
              <Rows rows={waiting} />
            </WorkCard>
          )}
          {added.length > 0 && (
            <WorkCard title="Added to costs" count={added.length}>
              <Rows rows={shown} />
              {shown.length < added.length && (
                <p className="work-more">
                  {shown.length} of {added.length}
                  <Link href="?all=1" scroll={false} className="btn btn-secondary btn-sm">
                    Show all
                  </Link>
                </p>
              )}
            </WorkCard>
          )}
          {ours.length > 0 && (
            <details className="work-group">
              <summary>
                Not charged to owners <span>{ours.length}</span>
              </summary>
              <Rows rows={ours} />
            </details>
          )}
        </>
      )}
    </div>
  );
}

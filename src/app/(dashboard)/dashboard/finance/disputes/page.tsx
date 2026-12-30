import Link from "next/link";
import { DateTile, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { listOpenDisputes, type DisputeListRow } from "@/features/finance/dispute-queries";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Owner disputes" };
export const dynamic = "force-dynamic";

function Rows({ rows }: { rows: DisputeListRow[] }) {
  return (
    <ul className="stays disputes">
      {rows.map((d) => (
        <li key={d.threadId}>
          <DateTile iso={baliDate(new Date(d.openedAt))} tone={d.threadStatus === "open" ? "danger" : undefined} />
          <div className="who">
            <Link href={`/dashboard/finance/disputes/${d.threadId}`}>{d.ownerName}</Link>
            <small>
              {d.periodLabel}
              {d.villaCode ? `, ${d.villaCode}` : ""}
            </small>
          </div>
          {d.threadStatus === "open" ? <span className="said">{d.reasonKind ? d.reasonLabel : "No reason given"}</span> : <StateDot tone="quiet">Settled</StateDot>}
          <span className="sum">{formatMoneyMinor(d.netPayoutMinor, d.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function OwnerDisputesPage() {
  const rows = await listOpenDisputes({ includeResolved: true });
  const open = rows.filter((r) => r.threadStatus === "open");
  const settled = rows.filter((r) => r.threadStatus !== "open");
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance", label: "Finance" }} title="Owner disputes" lead="Statements an owner does not agree with. The money waits until you settle it." />
      {open.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="Every owner agrees">
          When an owner does not agree with a statement, the talk about it opens here.
        </WorkEmpty>
      ) : (
        <WorkCard title="Waiting for an answer" count={open.length}>
          <Rows rows={open} />
        </WorkCard>
      )}
      {settled.length > 0 && (
        <details className="work-group">
          <summary>
            Settled <span>{settled.length}</span>
          </summary>
          <Rows rows={settled} />
        </details>
      )}
    </div>
  );
}

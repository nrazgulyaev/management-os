import Link from "next/link";
import { notFound } from "next/navigation";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { CountActions, CountedInput } from "@/components/inventory-counts/count-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getInventoryCountById } from "@/features/inventory/counts-services";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Stock count" };
export const dynamic = "force-dynamic";

const WHERE: Record<string, { label: string; lead: string }> = {
  draft: { label: "Being counted", lead: "Write down what is really there. Each figure is saved as you go." },
  submitted: { label: "Waits for approval", lead: "The stock changes only when a manager approves it." },
  approved: { label: "Approved", lead: "This count is finished." },
  adjusted: { label: "Checked", lead: "This count is finished, the stock follows it." },
  cancelled: { label: "Dropped", lead: "These figures were not used." },
};

const amount = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 3 });

export default async function CountDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [count, ctx] = await Promise.all([getInventoryCountById(id), getCurrentUserContext()]);
  if (!count) notFound();
  const where = WHERE[count.status] ?? WHERE.draft!;
  const lines = count.lines.map((l) => ({ ...l, off: l.countedQuantity - (l.expectedQuantity ?? 0) }));
  const wrong = lines.filter((l) => l.off !== 0);
  const right = lines.length - wrong.length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/inventory/counts", label: "Counts" }}
        title={count.locationName}
        lead={where.lead}
        actions={lines.length > 0 && <CountActions id={count.id} status={count.status} canApprove={hasPermission(ctx, "inventory.count.approve")} off={wrong.length} />}
      />
      <DbStatusNotice />
      <FigureStrip
        lead={{
          label: where.label,
          value: lines.length === 0 ? "Empty" : `${right} of ${lines.length}`,
          share: lines.length === 0 ? 0 : right / lines.length,
          sub: lines.length === 0 ? "nothing to count" : "are as they should be",
        }}
        rest={[
          { label: "Fewer than expected", value: wrong.filter((l) => l.off < 0).length, sub: "items to look for", tone: wrong.some((l) => l.off < 0) ? "danger" : undefined },
          { label: "More than expected", value: wrong.filter((l) => l.off > 0).length, sub: "items nobody wrote down" },
          { label: "Started", value: stayMoment(count.createdAt), sub: count.approvedAt ? `Approved ${stayMoment(count.approvedAt)}` : count.countedAt ? `Counted ${stayMoment(count.countedAt)}` : count.countCode },
        ]}
      />
      <WorkCard title="What is there" count={lines.length} note={count.notes ?? undefined}>
        {lines.length === 0 ? (
          <p className="case-none">
            Nothing is written down for this place yet. <Link href="/dashboard/inventory/movements">Record what arrived there</Link>, then count it.
          </p>
        ) : (
          <ul className="stays counts">
            {lines.map((l) => (
              <li key={l.id} data-off={l.off !== 0 || undefined}>
                <div className="who">
                  <Link href={`/dashboard/inventory/items/${l.itemId}`}>{l.itemName}</Link>
                  {l.itemSku && <small>{l.itemSku}</small>}
                </div>
                <div className="when">
                  <small>Should be</small>
                  <b>
                    {amount(l.expectedQuantity ?? 0)} {l.itemUnit}
                  </b>
                </div>
                <div className="when">
                  <small>Counted</small>
                  {count.status === "draft" ? <CountedInput lineId={l.id} name={l.itemName} counted={l.countedQuantity} /> : <b>{amount(l.countedQuantity)}</b>}
                </div>
                <span className="gap">{l.off === 0 ? "All there" : l.off < 0 ? `${amount(-l.off)} missing` : `${amount(l.off)} extra`}</span>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

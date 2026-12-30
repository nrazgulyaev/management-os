import { humanize } from "@/lib/display";
import { notFound } from "next/navigation";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { requestOpen, requestState, sumByCurrency } from "@/components/procurement/purchase-rows";
import { RequestActions } from "@/components/procurement/request-actions";
import { PurchaseRequestLineAddButton } from "@/components/procurement/request-line-add-button";
import { getPurchaseRequestById } from "@/features/procurement/services";
import { listInventoryItems } from "@/features/inventory/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Purchase request" };
export const dynamic = "force-dynamic";

export default async function PurchaseRequestDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const pr = await getPurchaseRequestById(id);
  if (!pr) notFound();
  const ctx = await getCurrentUserContext();
  const canApprove = hasPermission(ctx, "procurement.approve");
  const canWrite = hasPermission(ctx, "procurement.write");
  const lineEditable = !["ordered", "cancelled", "rejected"].includes(pr.status);
  const items = canWrite && lineEditable ? await listInventoryItems() : [];
  const itemOptions = items.map((i) => ({
    id: i.id,
    label: i.sku ? `${i.name}, ${i.sku}` : i.name,
  }));

  const state = requestState(pr.status);
  const late = requestOpen(pr.status) && pr.requiredBy !== null && pr.requiredBy < baliDate();

  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: "/dashboard/procurement/requests", label: "Requests" }}
        title={pr.title}
        lead={`${pr.requestCode}, asked by ${pr.requestedByName ?? "the team"} on ${stayDay(baliDate(new Date(pr.createdAt)))}`}
        actions={<RequestActions id={pr.id} status={pr.status} canApprove={canApprove} />}
      />

      <FigureStrip
        lead={{ label: "About", value: pr.totalEstimatedMinor ? sumByCurrency([{ minor: pr.totalEstimatedMinor, currency: pr.currency }]) : "No sum yet", sub: state.label }}
        rest={[
          { label: "Needed by", value: pr.requiredBy ? stayDay(pr.requiredBy) : "No date", sub: late ? "already late" : `${humanize(pr.priority)} priority`, tone: late ? "danger" : undefined },
          { label: "Supplier", value: pr.supplierName ?? "Not chosen", sub: pr.villaCode ?? pr.projectName ?? "for all villas" },
        ]}
      />

      {pr.description && (
        <WorkCard title="Why it is needed">
          <p className="case-text">{pr.description}</p>
        </WorkCard>
      )}

      <WorkCard
        title="Items"
        count={pr.lines.length > 0 ? pr.lines.length : undefined}
        aside={canWrite && lineEditable && <PurchaseRequestLineAddButton requestId={pr.id} items={itemOptions} currency={pr.currency ?? "USD"} />}
      >
        {pr.lines.length === 0 ? (
          <p className="case-none">Nothing on the list yet.</p>
        ) : (
          <ul className="rules">
            {pr.lines.map((l) => (
              <li key={l.id}>
                <div>
                  <b>{l.description}</b>
                  <small>{l.estimatedUnitCostMinor !== null && l.currency ? `about ${formatMoneyMinor(l.estimatedUnitCostMinor, l.currency)} per ${l.unit}` : "no price yet"}</small>
                </div>
                <span>
                  {l.quantity.toLocaleString("en-GB")} {l.unit}
                </span>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

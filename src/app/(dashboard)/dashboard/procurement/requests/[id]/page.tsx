import Link from "next/link";
import { humanize } from "@/lib/display";
import { notFound } from "next/navigation";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { LineEditor, OrderFromRequest } from "@/components/procurement/purchase-client";
import { forVillas, orderState, requestOpen, requestState, sumByCurrency, Trail } from "@/components/procurement/purchase-rows";
import { RequestActions } from "@/components/procurement/request-actions";
import { PurchaseRequestLineAddButton } from "@/components/procurement/request-line-add-button";
import { getPurchaseLimit } from "@/features/procurement/limit";
import { latestPrices } from "@/features/procurement/prices";
import { aboveLimit, PAYS } from "@/features/procurement/purchase-pure";
import { getPurchaseRequestById } from "@/features/procurement/services";
import { listInventoryItems, listSuppliers } from "@/features/inventory/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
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
  const lineEditable = ["draft", "submitted"].includes(pr.status);
  const organizationId = await requireOrgId();
  const ordering = canWrite && pr.status === "approved" && pr.lines.length > 0;
  const [limit, prices, suppliers] = await Promise.all([
    getPurchaseLimit(organizationId),
    ordering || lineEditable ? latestPrices(organizationId) : [],
    ordering ? listSuppliers() : [],
  ]);
  const offers = (l: (typeof pr.lines)[number]) => prices.filter((p) => p.itemId !== null && p.itemId === l.itemId && p.currency === (l.currency ?? pr.currency)).sort((a, b) => (a.priceMinor < b.priceMinor ? -1 : a.priceMinor > b.priceMinor ? 1 : 0));
  const unpriced = pr.lines.some((l) => l.estimatedUnitCostMinor === null);
  const above = limit !== null && aboveLimit(limit, pr.totalEstimatedMinor ?? 0n, pr.currency, unpriced);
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
        actions={
          <>
            {ordering && (
              <OrderFromRequest
                requestId={pr.id}
                supplierId={pr.supplierId}
                currency={pr.currency ?? "IDR"}
                suppliers={suppliers.filter((s) => s.status === "active").map((s) => ({ id: s.id, label: s.name }))}
                lines={pr.lines.map((l) => ({ id: l.id, name: l.description, quantity: l.quantity, unit: l.unit, offers: offers(l).map((o) => ({ supplierId: o.supplierId, priceMinor: o.priceMinor.toString() })) }))}
              />
            )}
            <RequestActions id={pr.id} status={pr.status} canApprove={canApprove} canWrite={canWrite} />
          </>
        }
      />

      <FigureStrip
        lead={{ label: "About", value: pr.totalEstimatedMinor ? sumByCurrency([{ minor: pr.totalEstimatedMinor, currency: pr.currency }]) : "No sum yet", sub: state.label }}
        rest={[
          { label: "Needed by", value: pr.requiredBy ? stayDay(pr.requiredBy) : "No date", sub: late ? "already late" : `${humanize(pr.priority)} priority`, tone: late ? "danger" : undefined },
          { label: "Supplier", value: pr.supplierName ?? "Not chosen", sub: pr.villaCode ?? pr.projectName ?? "for all villas" },
          ...(pr.pays ? [{ label: "Who pays", value: PAYS[pr.pays].label, sub: "can be changed at payment" }] : []),
        ]}
      />

      {lineEditable && pr.lines.length > 0 && limit && (
        <p className="buy-alert" data-ok={!above || undefined}>
          {unpriced
            ? "Some items have no price, so this will need a yes. Enter the prices if you know them."
            : above
              ? `Above the limit of ${formatMoneyMinor(limit.amountMinor, limit.currency)}, so somebody has to say yes.`
              : `Within the limit of ${formatMoneyMinor(limit.amountMinor, limit.currency)}. It is approved as soon as you send it.`}
        </p>
      )}

      {!["cancelled", "rejected"].includes(pr.status) && (
        <Trail
          steps={[
            { step: "asked", who: pr.requestedByName, at: pr.createdAt },
            { step: "approved", who: pr.decidedByName, at: pr.decidedAt },
            { step: "ordered", who: pr.orders.map((o) => o.poCode).join(", ") || null, at: pr.orders.length > 0 ? "" : null },
          ]}
        />
      )}

      {pr.orders.length > 0 && (
        <WorkCard title="Orders" count={pr.orders.length}>
          <ul className="rules">
            {pr.orders.map((o) => (
              <li key={o.id}>
                <div>
                  <b><Link href={`/dashboard/procurement/orders/${o.id}`}>{o.supplierName ?? "No supplier yet"}</Link></b>
                  <small>{o.poCode}</small>
                </div>
                <small>{orderState(o.status).label}</small>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}

      {pr.description && (
        <WorkCard title="Why it is needed">
          <p className="case-text">{pr.description}</p>
        </WorkCard>
      )}

      <WorkCard
        title="Items"
        count={pr.lines.length > 0 ? pr.lines.length : undefined}
        aside={canWrite && lineEditable && <PurchaseRequestLineAddButton requestId={pr.id} items={itemOptions} currency={pr.currency ?? "IDR"} />}
      >
        {pr.lines.length === 0 ? (
          <p className="case-none">Nothing on the list yet.</p>
        ) : (
          <ul className="stays lines">
            {pr.lines.map((l) => {
              const best = lineEditable ? offers(l)[0] : undefined;
              return (
                <li key={l.id}>
                  <div className="who">
                    <b>{l.description}</b>
                    <small>{[forVillas(l.split), best && `best price ${formatMoneyMinor(best.priceMinor, best.currency)}, ${best.supplierName}`].filter(Boolean).join(" · ")}</small>
                  </div>
                  {canWrite && lineEditable ? (
                    <LineEditor key={`${l.quantity}:${l.estimatedUnitCostMinor}`} kind="request" lineId={l.id} name={l.description} unit={l.unit} quantity={l.quantity} priceMinor={l.estimatedUnitCostMinor?.toString() ?? null} currency={l.currency ?? pr.currency ?? "IDR"} />
                  ) : (
                    <div className="when">
                      <b>{l.quantity.toLocaleString("en-GB")} {l.unit}</b>
                      <small>{l.estimatedUnitCostMinor !== null && l.currency ? `about ${formatMoneyMinor(l.estimatedUnitCostMinor, l.currency)} each` : "no price yet"}</small>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

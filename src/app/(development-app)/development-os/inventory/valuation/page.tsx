import { humanize, showDate } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { Kpi, HandoffBadge } from "@/components/dashboard/primitives";
import { Table, THead, TBody, TR, TH, TD, TDNum } from "@/components/ui/table";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { requireInternalUser, AuthorizationError } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import {
  getValuationAsOf,
  getMovementCostReport,
  getProjectIssuedCost,
  reconcileValuation,
} from "@/lib/development/server/inventory/valuation";
import { ValuationRecomputeButton } from "@/components/development/warehouse/valuation-recompute-button";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata: Metadata = { title: "Stock valuation · Development OS" };
export const dynamic = "force-dynamic";

function usd(minor: bigint): string {
  const neg = minor < 0n;
  const a = neg ? -minor : minor;
  const whole = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}$${whole}.${(a % 100n).toString().padStart(2, "0")}`;
}

export default async function InventoryValuationPage({
  searchParams,
}: {
  searchParams: Promise<{ asOf?: string }>;
}) {
  try {
    await requireInternalUser();
  } catch (err) {
    if (err instanceof AuthorizationError) {
      return (
        <DevelopmentShell>
          <AccessForbidden backHref="/development-os" backLabel="Development OS" />
        </DevelopmentShell>
      );
    }
    throw err;
  }
  const params = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const asOf = params.asOf && /^\d{4}-\d{2}-\d{2}$/.test(params.asOf) ? params.asOf : today;

  const head = (
    <div className="page-header">
      <div className="left">
        <div className="crumb">
          <Link href="/development-os">Development OS</Link> /{" "}
          <Link href="/development-os/inventory/items">Warehouse stock</Link> /{" "}
          <span>Valuation</span>
        </div>
        <h1>Stock valuation</h1>
        <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
          Perpetual weighted-average cost per item and location, in USD. Receipts are valued at
          the purchase-order line price (converted at the PO&apos;s own FX rate); issues, transfers
          and adjustments leave at the current average cost. Visibility only — nothing here posts
          to budgets or the general ledger.
        </p>
      </div>
    </div>
  );

  if (!getDb()) {
    return (
      <DevelopmentShell>
        {head}
        <EmptyState variant="error" title="Database not configured" body="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const organizationId = await requireOrgId();

  const [report, costRows, projects, recon] = await Promise.all([
    safeQuery(
      "valuationAsOf",
      getValuationAsOf(organizationId, asOf),
      { asOf, rows: [], totalValueMinor: 0n, negativeCount: 0, unpricedCount: 0 },
      8000,
    ),
    safeQuery("movementCost", getMovementCostReport(organizationId, { to: asOf, limit: 60 }), [], 8000),
    safeQuery("projectIssued", getProjectIssuedCost(organizationId, { to: asOf }), [], 8000),
    safeQuery("valuationRecon", reconcileValuation(organizationId), null, 8000),
  ]);

  return (
    <DevelopmentShell>
      {head}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi label="Stock value" value={usd(report.totalValueMinor)} sub={`as of ${asOf}`} />
        <Kpi label="Item × location lines" value={report.rows.length || "—"} sub="with stock or value" />
        <Kpi
          label="Negative stock"
          value={report.negativeCount || "—"}
          sub="flagged lines"
          tone={report.negativeCount > 0 ? "warn" : undefined}
        />
        <Kpi
          label="Unpriced receipts"
          value={report.unpricedCount || "—"}
          sub="valued at $0 / current avg"
          tone={report.unpricedCount > 0 ? "gold" : undefined}
        />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 mt-4">
        <form className="flex items-end gap-2" method="get">
          <label className="text-[12px] text-ink-3">
            As of
            <input type="date" name="asOf" defaultValue={asOf} className="block border border-line-soft rounded px-2 py-1 text-[13px]" />
          </label>
          <button type="submit" className="btn btn-secondary btn-sm">Apply</button>
        </form>
        <ValuationRecomputeButton />
      </div>

      {recon ? (
        <p className="text-[12px] mt-3">
          {recon.ok ? (
            <HandoffBadge tone="ok">Ledger reconciles</HandoffBadge>
          ) : (
            <HandoffBadge tone="danger">Ledger does not reconcile — rebuild</HandoffBadge>
          )}{" "}
          <span className="text-ink-3">
            Ledger {usd(recon.totalLedgerMinor)} · lines {usd(recon.totalLinesMinor)}
            {recon.qtyDrift.length > 0
              ? ` · ${recon.qtyDrift.length} line(s) differ from stock balances (movements made before valuation started or rebuild needed)`
              : ""}
          </span>
        </p>
      ) : null}

      <div className="label mt-6 mb-2.5">Valuation by item and location</div>
      {report.rows.length === 0 ? (
        <EmptyState
          title="No valued stock"
          body="Receive stock against a purchase order, or rebuild the valuation from existing movements."
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>SKU</TH>
              <TH>Item</TH>
              <TH>Location</TH>
              <TH className="text-right">Qty</TH>
              <TH className="text-right">Avg cost / unit</TH>
              <TH className="text-right">Value</TH>
              <TH>Flags</TH>
            </TR>
          </THead>
          <TBody>
            {report.rows.map((r) => (
              <TR key={`${r.itemId}:${r.locationId}`}>
                <TD className="row-title">{r.sku}</TD>
                <TD>{r.itemName}</TD>
                <TD>
                  {r.locationCode} <span className="text-ink-3">({humanize(r.locationType)})</span>
                </TD>
                <TDNum>{r.qty} {r.unit}</TDNum>
                <TDNum>{r.wacPerUnitMinor == null ? "—" : usd(BigInt(Math.round(r.wacPerUnitMinor)))}</TDNum>
                <TDNum>{usd(r.valueMinor)}</TDNum>
                <TD>
                  {r.negative ? <HandoffBadge tone="danger">negative</HandoffBadge> : null}{" "}
                  {r.unpriced ? <HandoffBadge tone="gold">unpriced</HandoffBadge> : null}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <div className="label mt-8 mb-2.5">Cost issued to projects</div>
      {projects.length === 0 ? (
        <EmptyState title="Nothing issued to projects yet" body="Issues to site with a project appear here." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Project</TH>
              <TH className="text-right">Issued to site</TH>
              <TH className="text-right">Used direct</TH>
              <TH className="text-right">Returned</TH>
              <TH className="text-right">Net</TH>
            </TR>
          </THead>
          <TBody>
            {projects.map((p) => (
              <TR key={p.projectId}>
                <TD className="row-title">{p.projectName}</TD>
                <TDNum>{usd(p.issuedMinor)}</TDNum>
                <TDNum>{usd(p.usedDirectMinor)}</TDNum>
                <TDNum>{usd(p.returnedMinor)}</TDNum>
                <TDNum>{usd(p.netMinor)}</TDNum>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <div className="label mt-8 mb-2.5">Recent movements with cost (latest 60 legs)</div>
      {costRows.length === 0 ? (
        <EmptyState title="No valued movements" body="The ledger is empty until stock moves or is rebuilt." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Date</TH>
              <TH>Code</TH>
              <TH>Type</TH>
              <TH>SKU</TH>
              <TH>Location</TH>
              <TH>Project</TH>
              <TH className="text-right">Qty</TH>
              <TH className="text-right">Cost</TH>
              <TH>Basis</TH>
            </TR>
          </THead>
          <TBody>
            {costRows.map((r) => (
              <TR key={`${r.movementId}:${r.leg}`}>
                <TD>{showDate(r.date)}</TD>
                <TD>{r.code}</TD>
                <TD>{r.type.replace(/_/g, " ")}</TD>
                <TD>{r.sku}</TD>
                <TD>{r.locationCode}</TD>
                <TD>{r.projectName ?? "—"}</TD>
                <TDNum>{r.qtyDelta}</TDNum>
                <TDNum>{usd(r.costMinor)}</TDNum>
                <TD>
                  {r.costSource.replace(/_/g, " ")}{" "}
                  {r.negative ? <HandoffBadge tone="danger">negative</HandoffBadge> : null}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </DevelopmentShell>
  );
}

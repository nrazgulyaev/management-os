import { GlassStat } from "@/components/layout/portal-page-header";
import { StaffHero } from "@/components/dashboard/staff-hero";
import type { Metadata } from "next";
import Link from "next/link";
import {
} from "lucide-react";
import { DashboardKpi } from "@/components/ui/primitives";
import {
  HalfDonutGauge,
  HatchedBarChart,
  PatrolTimeline,
  type HatchedBarDatum,
  type KpiItem,
  type PatrolEvent,
} from "@/components/award";
import { Card } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { loadWarehouseCabinet } from "@/lib/development/server/cabinets/warehouse-cabinet-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { redirect } from "next/navigation";
import { gateCabinetForCurrentOrg } from "@/lib/billing/cabinet-gating";
import { APP_TIME_ZONE } from "@/lib/timezone";

/**
 * Mega-Sprint / Phase 5 — Warehouse Manager cabinet on Sprint-4 gold
 * standard. Replaces the Stage-10.5.A.3.2 CabinetGreetingBlock +
 * PageHeaderHero stack with <HeroGreetingAI>, swaps the headline KPI
 * grid for <KpiRowMixed> with a gold-solid hero (Low stock — the
 * inventory-watch metric), adds a Today's-pulse hatched-bar of daily
 * movement volume + a stock-health half-donut, and surfaces a
 * <PatrolTimeline> of the most recent inventory movements as the
 * activity rail. SpreadsheetView quick-entry routes for stock
 * movements + stocktake are deferred to follow-up sprints
 * (audit §D5: 0.5 day each).
 */

export const metadata: Metadata = { title: "Warehouse manager · Cabinet" };
export const dynamic = "force-dynamic";

function bucketLast7Days(
  rows: Array<{ isoDate: string; count: number }>,
  today: Date,
): HatchedBarDatum[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.isoDate, r.count);
  const out: HatchedBarDatum[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const n = counts.get(iso) ?? 0;
    out.push({
      label: d.toLocaleDateString("en-US", { timeZone: APP_TIME_ZONE, weekday: "narrow" }),
      value: Math.max(n, 1),
      status: n > 0 ? "active" : "inactive",
      caption: n > 0 ? String(n) : undefined,
    });
  }
  return out;
}

const INFLOW_TYPES = new Set([
  "received",
  "returned",
  "transferred",
  "adjusted",
]);

function movementKind(type: string): "check" | "incident" | "alert" {
  if (INFLOW_TYPES.has(type)) return "check";
  if (type === "damaged" || type === "lost" || type === "written_off")
    return "alert";
  return "incident";
}

function movementStatus(type: string): "ok" | "warn" | "alert" | "info" {
  if (INFLOW_TYPES.has(type)) return "ok";
  if (type === "damaged" || type === "lost" || type === "written_off")
    return "alert";
  if (type === "issued_to_site" || type === "used") return "info";
  return "warn";
}

export default async function WarehouseCabinetPage() {
  const __gateRedirect = await gateCabinetForCurrentOrg("warehouse-manager");
  if (__gateRedirect) redirect(__gateRedirect);

  const me = await getCurrentAppUser();

  const data = await safeQuery("warehouseCabinet", loadWarehouseCabinet(), {
    totalSkuCount: 0,
    lowStockItemsCount: 0,
    zeroStockItemsCount: 0,
    todayMovementsCount: 0,
    qaqcLinkedToMaterialsCount: 0,
    pendingDeliveriesCount: 0,
    movementsLast7Days: [],
    recentMovements: [],
  });

  const now = new Date();
  const dailyMovements = bucketLast7Days(data.movementsLast7Days, now);

  const kpis: KpiItem[] = [
    {
      label: "Low stock",
      value: String(data.lowStockItemsCount),
      delta:
        data.lowStockItemsCount === 0
          ? "All items above reorder point"
          : `${data.lowStockItemsCount} need re-order`,
      href: "/development-os/inventory?filter=low-stock",
    },
    {
      label: "Pending deliveries",
      value: String(data.pendingDeliveriesCount),
      delta:
        data.pendingDeliveriesCount === 0
          ? "No POs in flight"
          : "Open POs awaiting receipt",
      href: "/development-os/cabinets/procurement-manager/pos",
    },
    {
      label: "Movements today",
      value: String(data.todayMovementsCount),
      delta:
        data.todayMovementsCount === 0
          ? "No activity yet"
          : "Inflows + outflows",
      href: "/development-os/inventory/movements",
    },
    {
      label: "Zero stock",
      value: String(data.zeroStockItemsCount),
      delta:
        data.zeroStockItemsCount === 0
          ? "No outages"
          : "Out of stock now",
      href: "/development-os/inventory?filter=zero-stock",
    },
  ];

  // Stock health = active SKUs above their reorder point.
  const healthy = Math.max(0, data.totalSkuCount - data.lowStockItemsCount);
  const healthPct =
    data.totalSkuCount > 0
      ? Math.round((healthy / data.totalSkuCount) * 100)
      : 0;

  const timelineEvents: PatrolEvent[] = data.recentMovements.map((m) => ({
    id: m.id,
    timestamp: m.movementDate,
    status: movementStatus(m.movementType),
    kind: movementKind(m.movementType),
    title: `${m.movementType.replaceAll("_", " ")} · ${m.itemName ?? "—"}`,
    body: `Qty ${m.quantity}`,
    href: `/development-os/inventory/movements?focus=${m.id}`,
    statusLabel: m.movementType.replaceAll("_", " "),
  }));

  return (
    <DevelopmentShell>
      <div className="flex flex-col gap-8 md:gap-10">
        <StaffHero
          photo="project-aerial"
          lead="Stock, deliveries and materials issued to the site."
          actions={[
            { href: "/development-os/inventory/movements/quick-entry", label: "Record a movement" },
            { href: "/development-os/inventory/receiving", label: "Receive a delivery" },
            { href: "/development-os/inventory?filter=low-stock", label: "Running out" },
          ]}
        >
          {kpis.map((k) => (
            <Link key={k.label} href={k.href ?? "#"}>
              <GlassStat label={k.label} value={k.value} sub={k.delta} />
            </Link>
          ))}
        </StaffHero>

        <div>
          <h2 className="card-h">Movement cadence + stock health</h2>
          <p className="text-[13px] text-ink-3 mt-2">
            Daily inventory movement volume over the last 7 days, alongside the
            share of active SKUs above their reorder point.
          </p>
          <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-4 md:gap-5">
            <div className="rounded-3xl border border-line-soft bg-surface shadow-soft-card p-5 md:p-6 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-tertiary font-medium">
                  Last 7 days
                </span>
                <span className="text-xs text-ink-tertiary tabular-nums">
                  {data.totalSkuCount} active SKUs
                </span>
              </div>
              <HatchedBarChart
                data={dailyMovements}
                tone="gold"
                height={200}
              />
            </div>
            <HalfDonutGauge
              variant="emerald"
              value={healthPct}
              max={100}
              label={
                <>
                  <p className="text-display text-[28px] md:text-[36px] leading-none font-medium text-ink tabular-nums">
                    {healthPct}%
                  </p>
                  <p className="text-xs text-ink-tertiary mt-1">
                    SKUs above reorder
                  </p>
                </>
              }
              legend={[
                { label: `${healthy} healthy` },
                {
                  label: `${data.lowStockItemsCount} low`,
                  color: "var(--line-strong)",
                },
              ]}
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h2 className="card-h">Recent inventory movements</h2>
            <Link
              href="/development-os/inventory/movements"
              className="text-xs text-ink-tertiary hover:underline"
            >
              All movements</Link>
          </div>
          <p className="text-[13px] text-ink-3 mt-2">
            Last 8 inflows, outflows, and transfers across all locations.
          </p>
          {timelineEvents.length === 0 ? (
            <div className="rounded-3xl border border-line-soft bg-surface shadow-soft-card p-5 text-sm text-ink-tertiary">
              No movements yet. Log the first one from the quick-action
              strip above.
            </div>
          ) : (
            <PatrolTimeline
              events={timelineEvents}
              maxVisible={8}
              moreHref="/development-os/inventory/movements"
            />
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <div>
              <h2 className="card-h">Material quality</h2>
              <Card padding="default">
                <DashboardKpi
                  label="QA on materials"
                  value={String(data.qaqcLinkedToMaterialsCount)}
                  status={
                    data.qaqcLinkedToMaterialsCount === 0 ? "good" : "warn"
                  }
                  drillHref="/development-os/qa-qc?entity=material"
                  hint="Material-linked QA/QC issues"
                />
              </Card>
            </div>
          </div>

          <aside>
            <div>
              <h2 className="card-h">Jump to</h2>
              <ul className="grid grid-cols-1 gap-2">
                {[
                  {
                    href: "/development-os/inventory",
                    label: "Inventory & SKUs",
                  },
                  {
                    href: "/development-os/inventory/movements",
                    label: "Movements log",
                  },
                  {
                    href: "/development-os/inventory/receiving",
                    label: "Receiving",
                  },
                  {
                    href: "/development-os/qa-qc?entity=material",
                    label: "Material QA/QC",
                  },
                  {
                    href: "/development-os/cabinets/procurement-manager/pos",
                    label: "Open POs",
                  },
                ].map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="block rounded-md border border-line-soft bg-surface px-4 py-3 text-sm text-ink hover:border-line-strong transition-colors"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
              <DashboardKpi
                label="Total SKUs"
                value={String(data.totalSkuCount)}
                status="neutral"
                drillHref="/development-os/inventory"
                hint="Active items"
                className="mt-3"
              />
            </div>
          </aside>
        </div>
      </div>
    </DevelopmentShell>
  );
}

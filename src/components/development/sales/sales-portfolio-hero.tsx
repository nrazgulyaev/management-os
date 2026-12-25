/**
 * Dev OS redesign (2026-12, "clean dashboards") — Sales cabinet portfolio
 * hero: dark contracted-value panel with a 12-month trend, a live
 * inventory map of every unit, and a due-vs-paid collections chart.
 * Server-renderable SVG/CSS only.
 */
import Link from "next/link";
import type { SalesPortfolio } from "@/lib/development/server/cabinets/sales-portfolio-queries";
import {
  fillMonths,
  monthShort,
  trendPaths,
  usdCompact,
  type UnitSaleStatus,
} from "@/lib/development/server/cabinets/sales-portfolio-math";

const UNIT_STYLE: Record<UnitSaleStatus, { bg: string; fg: string; border?: string; label: string }> = {
  sold: { bg: "var(--ink)", fg: "#fff", label: "Sold" },
  reserved: { bg: "var(--gold)", fg: "#fff", label: "Reserved" },
  available: { bg: "var(--inset)", fg: "var(--ink-tertiary)", border: "1px dashed var(--line-strong)", label: "Available" },
};

export function SalesPortfolioHero({
  data,
  currentMonthIso,
}: {
  data: SalesPortfolio;
  /** YYYY-MM of "now" in the app time zone. */
  currentMonthIso: string;
}) {
  const contracted = fillMonths(data.contractedByMonth, currentMonthIso, 12, (monthIso) => ({
    monthIso,
    amountUsdMinor: 0n,
  }));
  // Cumulative contracted value reads as a growing pipeline.
  let running = 0;
  const cumulative = contracted.map((m) => (running += Number(m.amountUsdMinor) / 100));
  const hasTrend = cumulative.some((v) => v > 0);
  const w = 700;
  const h = 170;
  const { line, area, points } = trendPaths(cumulative, w, h, 12);
  const last = points[points.length - 1];

  const collections = fillMonths(data.collections, currentMonthIso, 6, (monthIso) => ({
    monthIso,
    dueUsdMinor: 0n,
    paidUsdMinor: 0n,
  }));
  const colMax = Math.max(1, ...collections.map((c) => Number(c.dueUsdMinor)));
  const t = data.totals;

  return (
    <section aria-label="Sales portfolio" className="flex flex-col gap-3.5">
      <div className="grid grid-cols-1 xl:grid-cols-[1.5fr_1fr] gap-3.5">
        {/* Dark hero */}
        <div
          className="relative overflow-hidden rounded-[var(--r-card-lg,20px)] p-6 text-white flex flex-col"
          style={{ background: "var(--gradient-ink-deep)" }}
        >
          <div
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none"
            style={{ width: 300, height: 300, left: -80, bottom: -150, background: "var(--accent)", filter: "blur(80px)", opacity: 0.5 }}
          />
          <div
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none"
            style={{ width: 220, height: 220, right: -40, top: -90, background: "var(--gold)", filter: "blur(70px)", opacity: 0.45 }}
          />
          <div className="relative flex flex-wrap justify-between gap-5">
            <div>
              <div className="text-[12px] opacity-65">Contracted sales value</div>
              <div className="text-[40px] font-medium tracking-[-0.04em] leading-none mt-2">
                {usdCompact(t.contractedUsdMinor)}
              </div>
              <div className="text-[12px] opacity-65 mt-2">
                {t.unitsSold} sold · {t.unitsReserved} reserved · {t.unitsAvailable} available
              </div>
            </div>
            <dl className="flex gap-6 text-[12px] m-0">
              <div>
                <dt className="opacity-65">Collected</dt>
                <dd className="text-[20px] font-medium m-0 mt-1">{usdCompact(t.collectedUsdMinor)}</dd>
              </div>
              <div>
                <dt className="opacity-65">Overdue</dt>
                <dd className="text-[20px] font-medium m-0 mt-1" style={{ color: t.overdueUsdMinor > 0n ? "#D9A58C" : undefined }}>
                  {usdCompact(t.overdueUsdMinor)}
                </dd>
              </div>
            </dl>
          </div>
          <div className="relative mt-6 flex-1 flex flex-col">
            {hasTrend ? (
              <>
                <div className="relative flex-1" style={{ minHeight: h }}>
                <svg
                  role="img"
                  aria-label={`Cumulative contracted value over the last 12 months, now ${usdCompact(t.contractedUsdMinor)}`}
                  viewBox={`0 0 ${w} ${h}`}
                  preserveAspectRatio="none"
                  style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", overflow: "visible" }}
                >
                  <defs>
                    <linearGradient id="sph-f" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#8FA376" stopOpacity="0.35" />
                      <stop offset="1" stopColor="#8FA376" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="sph-s" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0" stopColor="#8FA376" />
                      <stop offset="1" stopColor="#B8862B" />
                    </linearGradient>
                  </defs>
                  {[1, 2, 3].map((g) => (
                    <line key={g} x1={0} x2={w} y1={(h * g) / 4} y2={(h * g) / 4} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
                  ))}
                  <path d={area} fill="url(#sph-f)" />
                  <path d={line} fill="none" stroke="url(#sph-s)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </svg>
                {last ? (
                  <span
                    aria-hidden="true"
                    className="absolute rounded-full"
                    style={{ right: -5, top: `calc(${(last.y / h) * 100}% - 5px)`, width: 10, height: 10, background: "#B8862B", boxShadow: "0 0 0 6px rgba(177,151,252,0.25)" }}
                  />
                ) : null}
                </div>
                <div className="flex justify-between text-[11px] opacity-50 mt-2">
                  {contracted
                    .filter((_, i) => i % 2 === 1)
                    .map((m) => (
                      <span key={m.monthIso}>{monthShort(m.monthIso)}</span>
                    ))}
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col justify-end gap-4" style={{ minHeight: h }}>
                <div aria-hidden="true" className="flex items-end gap-1.5 flex-1" style={{ minHeight: 90 }}>
                  {Array.from({ length: 12 }, (_, i) => (
                    <span
                      key={i}
                      className="flex-1 rounded-[4px]"
                      style={{ height: `${18 + i * 6}%`, background: "rgba(255,255,255,0.07)", border: "1px dashed rgba(255,255,255,0.14)" }}
                    />
                  ))}
                </div>
                <p className="text-[13px] opacity-65 m-0">
                  No signed contracts in the last 12 months yet. Convert a paid reservation to a contract to start the trend.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Inventory map */}
        <div className="card p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-medium m-0">Inventory map</h2>
              <div className="text-[12px] text-ink-tertiary mt-0.5">Every unit, live status</div>
            </div>
            <Link href="/development-os/projects" className="text-[13px] text-accent hover:underline">
              Projects
            </Link>
          </div>
          <div className="flex flex-wrap gap-3 text-[12px] text-ink-tertiary mt-3">
            {(["sold", "reserved", "available"] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[3px]"
                  style={{ background: UNIT_STYLE[k].bg, border: UNIT_STYLE[k].border }}
                />
                {UNIT_STYLE[k].label}
              </span>
            ))}
          </div>
          {data.projects.length === 0 ? (
            <p className="text-[13px] text-ink-tertiary mt-4 mb-0">No projects with units yet.</p>
          ) : (
            data.projects.map((p) => {
              const sold = p.units.filter((u) => u.status === "sold").length;
              const reserved = p.units.filter((u) => u.status === "reserved").length;
              return (
                <div key={p.projectId} className="mt-4">
                  <div className="flex justify-between gap-2 text-[13px]">
                    <span className="truncate">{p.name.replace(/^\[DEMO\] /, "")}</span>
                    <span className="text-ink-tertiary whitespace-nowrap">
                      {sold}/{p.units.length} sold
                    </span>
                  </div>
                  <div
                    role="img"
                    aria-label={`${p.name}: ${sold} sold, ${reserved} reserved, ${p.units.length - sold - reserved} available`}
                    className="flex flex-wrap gap-1.5 mt-2"
                  >
                    {p.units.map((u) => {
                      const st = UNIT_STYLE[u.status];
                      return (
                        <span
                          key={u.villaId}
                          title={`${u.unitCode} · ${st.label}`}
                          className="inline-flex items-center justify-center rounded-[9px] text-[10px] font-medium"
                          style={{ minWidth: 38, height: 34, padding: "0 6px", background: st.bg, color: st.fg, border: st.border }}
                        >
                          {u.unitCode.length > 6 ? u.unitCode.slice(-6) : u.unitCode}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Collections */}
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-medium m-0">Collections</h2>
            <div className="text-[12px] text-ink-tertiary mt-0.5">Buyer invoices due vs paid · last 6 months</div>
          </div>
          <div className="flex gap-4 text-[12px] text-ink-tertiary">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px]" style={{ background: "var(--inset)" }} />
              Due
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px]" style={{ background: "var(--accent)" }} />
              Paid
            </span>
          </div>
        </div>
        <div
          role="img"
          aria-label={`Collections by month: ${collections
            .map((c) => `${monthShort(c.monthIso)} due ${usdCompact(c.dueUsdMinor)}, paid ${usdCompact(c.paidUsdMinor)}`)
            .join("; ")}`}
          className="grid grid-cols-2 lg:grid-cols-6 gap-3 items-end mt-4"
          style={{ height: 150 }}
        >
          {collections.map((c) => {
            const due = (Number(c.dueUsdMinor) / colMax) * 120;
            const paid = (Number(c.paidUsdMinor) / colMax) * 120;
            return (
              <div key={c.monthIso} className="flex flex-col items-center gap-1.5 h-full justify-end">
                <span className="text-[10.5px] text-ink-tertiary">{c.dueUsdMinor > 0n ? usdCompact(c.paidUsdMinor) : ""}</span>
                <div className="flex items-end gap-1 w-full justify-center" style={{ height: 120 }}>
                  <div className="rounded-[5px]" style={{ width: "34%", height: Math.max(due, 2), background: "var(--inset)" }} />
                  <div
                    className="rounded-[5px]"
                    style={{ width: "34%", height: Math.max(paid, 2), background: "linear-gradient(180deg, var(--gold), var(--accent))" }}
                  />
                </div>
                <span className="text-[11px] text-ink-tertiary">{monthShort(c.monthIso)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

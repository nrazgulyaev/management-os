import { showDate } from "@/lib/display";
import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getMyForecast } from "@/lib/investor-portal/queries";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { PortalKpi } from "@/components/investor-portal/portal-primitives";
import { formatUsdMinor } from "@/lib/development/constants/investor-constants";
import { loadLpFundAnalytics } from "@/lib/development/server/investor/fund-analytics-queries";
import { listPublishedForecastsForInvestor } from "@/lib/development/server/feasibility/feasibility";
import { ProjectForecasts } from "@/components/investor-portal/project-forecasts";
import { CardHead, SplitBar } from "@/components/portal/portal-blocks";
import { usdShort } from "@/features/investor-portal/investor-home-math";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Forecasts · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

const CONFIDENCE_LABEL: Record<string, string> = {
  low_confidence: "Insufficient history (need ≥2 completed distributions)",
  rolling_average: "Rolling average over completed distributions",
  trimmed_average:
    "Trimmed average — highest + lowest dropped to reduce surprise",
};

const CONFIDENCE_BADGE: Record<string, string> = {
  low_confidence: "bg-warning-weak text-warning",
  rolling_average: "bg-info-weak text-info",
  trimmed_average: "bg-success-weak text-success",
};

function pct(fraction: number | null): string {
  if (fraction === null || !Number.isFinite(fraction)) return "—";
  return `${(fraction * 100).toFixed(1)}%`;
}

function multiple(x: number): string {
  if (!Number.isFinite(x) || x <= 0) return "—";
  return `${x.toFixed(2)}×`;
}

export default async function PortalForecastsPage() {
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const [result, fund, projectForecasts] = await Promise.all([
    getMyForecast({ horizonQuarters: 4 }),
    loadLpFundAnalytics().catch(() => null),
    listPublishedForecastsForInvestor(session.investorId).catch(() => []),
  ]);

  const analytics = fund?.analytics ?? null;
  const hasAnalytics = !!analytics && !analytics.isEmpty;

  // Net IRR / MOIC come from the LP's real dated cashflows plus the current
  // value of the share. With no contributions yet the page says so instead
  // of inventing return numbers.
  const netIrr = hasAnalytics ? analytics!.netIrr : null;
  const moicNow = hasAnalytics ? analytics!.moic : 0;
  const dpiNow = hasAnalytics ? analytics!.dpi : 0;
  const targetIrr = analytics?.targetIrr ?? 0.08;
  const totalValue = hasAnalytics ? analytics!.distributedMinor + analytics!.residualNavMinor : 0n;
  const moved = fund?.movedSinceValuationMinor ?? 0n;
  const valueNote = [
    fund?.valuedAt ? `Last valued on ${showDate(fund.valuedAt)}.` : null,
    moved < 0n ? `${usdShort(-moved)} paid to you after that is not counted twice.` : null,
    moved > 0n ? `${usdShort(moved)} you paid in after that is added.` : null,
    fund?.hasUnvalued ? "Projects without a valuation are counted at the capital still in them." : null,
  ].filter(Boolean).join(" ");

  // --- What if the share were worth more or less -------------------------
  const cases =
    hasAnalytics && analytics!.residualNavMinor > 0n
      ? [
          { name: "Share worth 25% more", a: fund!.sensitivity.up, barClass: "bg-ok" },
          { name: "Share as valued now", a: analytics!, barClass: "bg-amber" },
          { name: "Share worth 25% less", a: fund!.sensitivity.down, barClass: "bg-warning" },
        ]
      : [];
  const scenarios = cases.map((c) => ({
    name: c.name,
    irr: pct(c.a.netIrr),
    moic: multiple(c.a.moic),
    barClass: c.barClass,
    width: Math.round((c.a.moic / cases[0]!.a.moic) * 100),
  }));

  // --- Forecast basis ---------------------------------------------------
  // Real, LP-specific inputs the forecast actually rests on — replaces
  // the previously hardcoded sales-pace / price / cost assumptions that
  // were never sourced from this LP's data.
  const basis: Array<[string, string]> = hasAnalytics
    ? [
        ["Contributed", formatUsdMinor(analytics!.contributedMinor)],
        ["Distributed", formatUsdMinor(analytics!.distributedMinor)],
        ["Value of your share now", formatUsdMinor(analytics!.residualNavMinor)],
        ["Target hurdle", pct(targetIrr)],
        [
          "Completed distributions",
          String(result.completedCount),
        ],
      ]
    : [];

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle="Forecasts"
    >
      <div className="flex flex-col gap-5">
        <Link
          href="/investor-portal/dashboard"
          className="inline-flex w-fit items-center gap-1 text-sm text-ink-secondary transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
          Back
        </Link>

        {/* Page header — eyebrow + display title */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="portal-title">
              Return forecast
            </h1>
            <p className="mt-1 text-[13.5px] text-ink-tertiary">
              Your return so far, with the current value of your share,
              and a distribution forecast over the next{" "}
              {result.forecast.quarters.length} quarters
            </p>
          </div>
        </div>

        {/* Net IRR · MOIC · DPI; "—" when there is no contribution history. */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <PortalKpi
            label="Net IRR"
            value={pct(netIrr)}
            hint="a year, with your share at today's value"
          />
          <PortalKpi
            label="MOIC"
            value={hasAnalytics ? multiple(moicNow) : "—"}
            hint="(received + value of your share) ÷ paid in"
            tone="amber"
          />
          <PortalKpi
            label="DPI"
            value={hasAnalytics ? multiple(dpiNow) : "—"}
            hint="received ÷ paid in"
          />
        </div>

        {/* Developer-published project scenarios (feasibility snapshots). */}
        <ProjectForecasts forecasts={projectForecasts} />

        {hasAnalytics && totalValue > 0n && (
          <section className="soft-card">
            <CardHead
              title={<>What your money <em>became</em></>}
              note={`You paid in ${usdShort(analytics!.contributedMinor)}. ${valueNote}`.trim()}
            />
            <SplitBar
              title="Received plus the value of your share"
              total={usdShort(totalValue)}
              parts={[
                { label: "Received", display: usdShort(analytics!.distributedMinor), value: Number(analytics!.distributedMinor), tone: "main" },
                { label: "Your share now", display: usdShort(analytics!.residualNavMinor), value: Number(analytics!.residualNavMinor), tone: "second" },
              ]}
            />
          </section>
        )}

        {/* Illustrative sensitivity + real forecast basis */}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <section className="rounded-[18px] border border-line bg-panel p-[22px] shadow-soft-card">
            <div className="mb-3.5 flex items-baseline justify-between gap-3">
              <h3 className="font-display text-[17px] font-medium tracking-[-0.01em] text-ink">
                If your share were worth more or less
              </h3>
              <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.08em] text-ink-tertiary">
                Illustrative
              </span>
            </div>
            {scenarios.length === 0 ? (
              <p className="py-2 text-[13px] text-ink-tertiary">
                This appears once your share has a value, after your first
                capital call is received.
              </p>
            ) : (
              <>
                {scenarios.map((s) => (
                  <div
                    key={s.name}
                    className="border-b border-line-soft py-3 last:border-b-0"
                  >
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <span className="text-sm font-semibold text-ink">
                        {s.name}
                      </span>
                      <span className="font-mono text-[13px] tabular-nums text-ink-secondary">
                        IRR {s.irr} · {s.moic}
                      </span>
                    </div>
                    <div className="h-[7px] overflow-hidden rounded-[4px] bg-line-soft">
                      <div
                        className={`h-full rounded-[4px] ${s.barClass}`}
                        style={{ width: `${s.width}%` }}
                      />
                    </div>
                  </div>
                ))}
                <p className="mt-3 text-[11.5px] leading-relaxed text-ink-tertiary">
                  Your return recalculated with the share worth 25% more
                  or less today. Not a forecast or a guarantee.
                </p>
              </>
            )}
          </section>

          <section className="rounded-[18px] border border-line bg-panel p-[22px] shadow-soft-card">
            <h3 className="mb-3.5 font-display text-[17px] font-medium tracking-[-0.01em] text-ink">
              Forecast basis
            </h3>
            {basis.length === 0 ? (
              <p className="py-2 text-[13px] text-ink-tertiary">
                Your forecast basis appears once your first capital call is
                received.
              </p>
            ) : (
              basis.map(([label, value]) => (
                <div
                  key={label}
                  className="flex items-center justify-between gap-3 border-b border-line-soft py-[9px] last:border-b-0"
                >
                  <span className="text-[13px] text-ink-tertiary">
                    {label}
                  </span>
                  <span className="font-mono text-[13px] tabular-nums font-semibold text-ink-secondary">
                    {value}
                  </span>
                </div>
              ))
            )}
            <div className="mt-3.5 flex items-center justify-between gap-3">
              <span className="text-[12px] text-ink-tertiary">
                As of
              </span>
              <span className="font-mono text-[12px] tabular-nums text-ink-secondary">
                {showDate(result.asOf)}
              </span>
            </div>
          </section>
        </div>

        {/* Distribution forecast history table */}
        <section className="overflow-hidden rounded-[18px] border border-line bg-panel shadow-soft-card">
          <div className="flex flex-wrap items-baseline justify-between gap-3 px-[22px] pb-1.5 pt-[22px]">
            <h3 className="font-display text-[17px] font-medium tracking-[-0.01em] text-ink">
              Distribution forecast
            </h3>
            <span className="font-mono text-[12px] tabular-nums text-ink-tertiary">
              {formatUsdMinor(result.forecast.totalProjectedMinor)} projected ·{" "}
              {result.completedCount} completed
            </span>
          </div>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="border-b border-line px-4 pb-[11px] pt-2 text-left font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-tertiary">
                  Period
                </th>
                <th className="border-b border-line px-4 pb-[11px] pt-2 text-right font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-tertiary">
                  Projected
                </th>
                <th className="border-b border-line px-4 pb-[11px] pt-2 text-left font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-tertiary">
                  Basis
                </th>
              </tr>
            </thead>
            <tbody>
              {result.forecast.quarters.map((q) => (
                <tr
                  key={`${q.year}-Q${q.quarter}`}
                  className="border-b border-line-soft last:border-b-0"
                >
                  <td className="px-4 py-3.5 font-mono text-[13.5px] font-semibold tabular-nums text-ink">
                    Q{q.quarter} {q.year}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-[13.5px] tabular-nums text-ink-secondary">
                    {formatUsdMinor(q.projectedAmountMinor)}
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] ${
                        CONFIDENCE_BADGE[q.confidence] ??
                        "bg-muted text-ink-secondary"
                      }`}
                    >
                      {CONFIDENCE_LABEL[q.confidence] ?? q.confidence}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <p className="text-[12px] leading-relaxed text-ink-tertiary">
          As of {showDate(result.asOf)}. Net IRR,
          MOIC and DPI are computed from your actual dated cashflows; Net IRR and
          MOIC also count the current value of your share, which you have not
          received yet. The
          distribution forecast uses a rolling average over your completed
          distributions; with ≥4 completed distributions, the highest and
          lowest are dropped before averaging to reduce surprise. The
          final return depends on project performance, capital-return priority and
          Director discretion, and is not a guarantee.
        </p>
      </div>
    </PortalShell>
  );
}

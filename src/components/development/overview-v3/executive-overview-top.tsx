import Link from "next/link";

/**
 * Development OS executive overview — "Limestone & olive" top block.
 * Pure presentational server component; every value comes from props the
 * page already loads (company snapshot, snapshot history, alerts, sales
 * portfolio). Nothing is computed that is not present in that data.
 */

export interface OverviewAlert {
  id: string;
  alertCode: string;
  title: string;
  severity: string;
}

export interface OverviewForecastPoint {
  label: string;
  value: number;
  text: string;
}

const CARD_BG = {
  aerial: "url(/os/project-aerial.webp)",
  hillside: "url(/os/villa-hillside.webp)",
  courtyard: "url(/os/villa-courtyard.webp)",
} as const;

const W = 600;
const H = 190;
const PAD = 8;

function buildCurve(
  history: number[],
  forecast: OverviewForecastPoint[],
): { actual: string; area: string; plan: string; ok: boolean } {
  const all = [...history, ...forecast.map((f) => f.value)];
  const n = all.length;
  if (history.length < 2 || n < 2) return { actual: "", area: "", plan: "", ok: false };
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: number) => H - PAD - ((v - min) / span) * (H - PAD * 2);
  const pts = history.map((v, i) => `${x(i).toFixed(1)} ${y(v).toFixed(1)}`);
  const actual = `M${pts.join(" L")}`;
  const lastX = x(history.length - 1).toFixed(1);
  const area = `${actual} L${lastX} ${H} L0 ${H} Z`;
  const planPts = [
    `${lastX} ${y(history[history.length - 1]).toFixed(1)}`,
    ...forecast.map((f, i) => `${x(history.length + i).toFixed(1)} ${y(f.value).toFixed(1)}`),
  ];
  const plan = forecast.length > 0 ? `M${planPts.join(" L")}` : "";
  return { actual, area, plan, ok: true };
}

function sevPill(severity: string): string {
  return severity === "critical" || severity === "high" ? "High" : severity === "medium" ? "Medium" : "Low";
}

export function ExecutiveOverviewTop({
  cashOnHand,
  cashDelta,
  runway,
  cashSeries,
  forecast,
  cashGaps,
  alerts,
  highSevCount,
  unitsSold,
  unitsReserved,
  unitsAvailable,
  onTrackPct,
  activeProjects,
  highRiskItems,
  collectedText,
  contractedText,
  overdueText,
}: {
  cashOnHand: string;
  cashDelta: string | null;
  runway: string;
  cashSeries: number[];
  forecast: OverviewForecastPoint[];
  cashGaps: number;
  alerts: OverviewAlert[];
  highSevCount: number;
  unitsSold: number;
  unitsReserved: number;
  unitsAvailable: number;
  onTrackPct: number;
  activeProjects: number;
  highRiskItems: number;
  collectedText: string | null;
  contractedText: string | null;
  overdueText: string | null;
}) {
  const curve = buildCurve(cashSeries, forecast);
  const topAlerts = alerts.slice(0, 2);
  const unitTotal = unitsSold + unitsReserved + unitsAvailable;

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <div className="flex flex-wrap gap-5">
        {/* Hero: cash on hand + history / forecast curve */}
        <section
          className="flex min-w-0 flex-col gap-4 rounded-[22px] border bg-white p-6"
          style={{ flex: "2 1 min(100%, 440px)", borderColor: "var(--t-line)" }}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[13px]" style={{ color: "var(--t-ink-3)" }}>
                Cash on hand
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-3">
                <div
                  className="tx-serif break-words leading-none"
                  style={{ fontSize: "clamp(40px, 6vw, 68px)", color: "var(--t-ink)" }}
                >
                  {cashOnHand}
                </div>
                {cashDelta ? (
                  <span
                    className="rounded-full px-2.5 py-1 text-[13px] font-semibold"
                    style={{ background: "var(--t-accent-weak)", color: "var(--t-accent-deep)" }}
                  >
                    {cashDelta} · 30d
                  </span>
                ) : null}
                <span
                  className="rounded-full px-2.5 py-1 text-[13px] font-semibold"
                  style={{ background: "var(--t-second-weak)", color: "#5C3F06" }}
                >
                  Payroll runway {runway}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-4 text-[13px]" style={{ color: "var(--t-ink-3)" }}>
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="inline-block h-[2px] w-3.5" style={{ background: "var(--t-accent)" }} />
                Actual
              </span>
              {curve.plan ? (
                <span className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3.5"
                    style={{ borderTop: "2px dashed var(--t-second)" }}
                  />
                  Forecast
                </span>
              ) : null}
            </div>
          </div>

          {curve.ok ? (
            <>
              <svg
                role="img"
                aria-label={`Cash on hand over the last ${cashSeries.length} snapshots${
                  forecast.length ? `, with forecast ${forecast.map((f) => `${f.label} ${f.text}`).join(", ")}` : ""
                }`}
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                style={{ width: "100%", height: 190, display: "block" }}
              >
                <defs>
                  <linearGradient id="ov3-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#4F5D2F" stopOpacity=".2" />
                    <stop offset="1" stopColor="#4F5D2F" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={`M0 ${H * 0.25}H${W}M0 ${H * 0.5}H${W}M0 ${H * 0.75}H${W}`} stroke="#E9EAE0" strokeWidth="1" />
                <path d={curve.area} fill="url(#ov3-fill)" />
                <path d={curve.actual} fill="none" stroke="#4F5D2F" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                {curve.plan ? (
                  <path
                    d={curve.plan}
                    fill="none"
                    stroke="#B8862B"
                    strokeWidth="2"
                    strokeDasharray="6 6"
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null}
              </svg>
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-[12px]" style={{ color: "var(--t-ink-4)" }}>
                <span>{cashSeries.length} daily snapshots</span>
                {forecast.map((f) => (
                  <span key={f.label}>
                    {f.label} · {f.text}
                  </span>
                ))}
                <span>{cashGaps} cash gaps identified</span>
              </div>
            </>
          ) : (
            <p className="m-0 rounded-[14px] px-4 py-6 text-[13px]" style={{ background: "var(--t-raised)", color: "var(--t-ink-3)" }}>
              The cash curve appears once at least two daily snapshots exist.
            </p>
          )}
        </section>

        {/* Olive risk radar */}
        <section
          className="tx-hero flex min-w-0 flex-col gap-3.5 rounded-[22px] p-6"
          style={{ flex: "1 1 min(100%, 280px)" }}
        >
          <div className="flex items-center gap-2 text-[13px]" style={{ color: "#EEF1DF" }}>
            <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: "#E7C26A" }} />
            Risk radar
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="tx-glass rounded-full px-3 py-2 text-[13px] font-semibold text-white">
              {highSevCount} high-severity
            </span>
            <span
              className="rounded-full px-3 py-2 text-[13px] font-semibold"
              style={{ background: "#F3E2B8", color: "#5C3F06" }}
            >
              {highRiskItems} high-risk items
            </span>
          </div>
          {topAlerts.length === 0 ? (
            <p className="tx-serif m-0 text-[24px] leading-tight text-white">No open alerts. The radar is quiet.</p>
          ) : (
            <>
              <p className="tx-serif m-0 break-words text-[24px] leading-tight text-white">
                {alerts.length >= 5 ? "5+" : alerts.length} open {alerts.length === 1 ? "alert" : "alerts"}
                {highSevCount > 0 ? `, ${highSevCount} high-severity.` : ". Nothing high-severity right now."}
              </p>
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[14px]">
                {topAlerts.map((a) => (
                  <li key={a.id} className="min-w-0">
                    <Link
                      href={`/development-os/risk-radar/${a.alertCode}`}
                      className="tx-glass flex min-h-[44px] items-center justify-between gap-3 rounded-[14px] px-3.5 py-2.5 text-white"
                    >
                      <span className="min-w-0 truncate">{a.title}</span>
                      <span className="shrink-0 text-[12px] opacity-90">{sevPill(a.severity)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Link
            href="/development-os/risk-radar"
            className="mt-auto inline-flex min-h-[44px] items-center self-start rounded-[12px] px-4 text-[14px] font-semibold"
            style={{ background: "#F4F3EA", color: "#2C3519" }}
          >
            Open risk radar
          </Link>
        </section>
      </div>

      {/* Photo KPI cards */}
      <div className="grid gap-5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))" }}>
        <article className="tx-card min-w-0" style={{ backgroundImage: CARD_BG.aerial }}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-medium">
            <span>Units sold</span>
            <span className="tx-glass rounded-full px-2.5 py-1">{unitsReserved} reserved</span>
          </div>
          <div className="tx-glass min-w-0 rounded-[16px] px-4 py-4">
            <div className="tx-serif text-[44px] leading-none">
              {unitTotal > 0 ? `${unitsSold} / ${unitTotal}` : "—"}
            </div>
            <div className="mt-2 text-[13px]">{unitsAvailable} units still available</div>
          </div>
        </article>

        <article className="tx-card min-w-0" style={{ backgroundImage: CARD_BG.hillside }}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-medium">
            <span>Projects on schedule</span>
            <span className="tx-glass rounded-full px-2.5 py-1">
              {activeProjects} active
            </span>
          </div>
          <div className="tx-glass min-w-0 rounded-[16px] px-4 py-4">
            <div className="tx-serif text-[44px] leading-none">
              {activeProjects > 0 ? `${onTrackPct.toFixed(0)}%` : "—"}
            </div>
            <div className="mt-2 text-[13px]">Share of projects on track</div>
          </div>
        </article>

        <article className="tx-card min-w-0" style={{ backgroundImage: CARD_BG.courtyard }}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] font-medium">
            <span>Buyer cash collected</span>
            {overdueText ? <span className="tx-glass rounded-full px-2.5 py-1">{overdueText} overdue</span> : null}
          </div>
          <div className="tx-glass min-w-0 rounded-[16px] px-4 py-4">
            <div className="tx-serif break-words text-[44px] leading-none">{collectedText ?? "—"}</div>
            <div className="mt-2 text-[13px]">
              {contractedText ? `of ${contractedText} contracted` : "No contracts yet"}
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}

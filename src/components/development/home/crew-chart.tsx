import { smoothPath } from "@/components/dashboard/overview-charts-math";
import { showDate } from "@/lib/display";

export interface CrewReport {
  site: string;
  /** YYYY-MM-DD */
  date: string;
  workers: number;
}

const DAY_MS = 86_400_000;
const at = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const short = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** People at work: the latest figure of each site, and one line per site over the days it reported. */
export function CrewChart({ reports }: { reports: CrewReport[] }) {
  const bySite = new Map<string, Map<number, number>>();
  for (const r of [...reports].sort((a, b) => at(a.date) - at(b.date))) {
    if (!bySite.has(r.site)) bySite.set(r.site, new Map());
    bySite.get(r.site)!.set(at(r.date), r.workers);
  }
  const days = [...new Set(reports.map((r) => at(r.date)))].sort((a, b) => a - b);
  const first = days[0]!;
  const span = Math.max(DAY_MS, days[days.length - 1]! - first);
  const top = Math.max(1, ...reports.map((r) => r.workers));
  const x = (d: number) => (days.length === 1 ? 50 : 7 + ((d - first) / span) * 86);
  const y = (n: number) => 100 - (n / top) * 82;

  const step = Math.ceil(days.length / 4);
  const ticks = days.filter((_, i) => (days.length - 1 - i) % step === 0);
  const lines = [...bySite].map(([site, values]) => {
    const pts = [...values].map(([d, n]) => ({ x: x(d), y: y(n) }));
    return { site, pts, latest: [...values.values()].pop()!, path: smoothPath(pts) };
  });

  return (
    <div className="crew">
      <ul className="now">
        {lines.map((l, i) => (
          <li key={l.site} data-site={i}><b>{l.latest}</b><span>{l.site}</span></li>
        ))}
      </ul>
      <div
        className="plot"
        role="img"
        aria-label={`People at work by report: ${reports.map((r) => `${r.site}, ${showDate(r.date)}: ${r.workers}`).join("; ")}`}
      >
        <svg className="areas" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {lines.map((l, i) => l.pts.length > 1 && (
            <path key={l.site} data-site={i} d={`${l.path} L${l.pts[l.pts.length - 1]!.x} 100 L${l.pts[0]!.x} 100 Z`} />
          ))}
        </svg>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {lines.map((l, i) => <path key={l.site} data-site={i} className="line" d={l.path} vectorEffect="non-scaling-stroke" />)}
        </svg>
        {lines.map((l, i) => {
          const end = l.pts[l.pts.length - 1]!;
          return <i key={l.site} data-site={i} style={{ left: `${end.x}%`, top: `${end.y}%` }} />;
        })}
      </div>
      <div className="ticks" aria-hidden>
        {ticks.map((d) => <small key={d} style={{ left: `${x(d)}%` }}>{short(d)}</small>)}
      </div>
    </div>
  );
}

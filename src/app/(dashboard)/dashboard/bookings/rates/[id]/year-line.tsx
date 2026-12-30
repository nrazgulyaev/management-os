import { formatWholeMoney } from "@/lib/money";

/** The price of every night as one stepped line; closed nights are gaps. */
export function YearLine({ nights, currency }: { nights: { date: string; nightlyRateMinor: number; stopSell: boolean }[]; currency: string }) {
  const prices = nights.filter((n) => !n.stopSell).map((n) => n.nightlyRateMinor);
  if (prices.length === 0) return <p className="case-none">Every night is closed.</p>;
  const max = Math.max(...prices);
  const min = Math.min(...prices);
  const y = (v: number) => 96 - (max === min ? 0.5 : (v - min) / (max - min)) * 70;

  const runs: { from: number; to: number; path: string }[] = [];
  nights.forEach((n, i) => {
    if (n.stopSell) return;
    const last = runs.at(-1);
    const h = y(n.nightlyRateMinor).toFixed(1);
    if (last && last.to === i) {
      last.to = i + 1;
      last.path += `V${h}H${i + 1}`;
    } else runs.push({ from: i, to: i + 1, path: `M${i} ${h}H${i + 1}` });
  });
  const months = nights.flatMap((n, i) => (n.date.endsWith("-01") ? [{ at: i, name: new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(new Date(`${n.date}T00:00:00Z`)) }] : []));
  const levels = max === min ? [max] : [max, min];

  return (
    <figure className="year-line">
      <div className="plot">
        {levels.map((v) => (
          <span key={v} className="lvl" style={{ top: `${y(v)}%` }}>
            {formatWholeMoney(v, currency)}
          </span>
        ))}
        <svg viewBox={`0 0 ${nights.length} 100`} preserveAspectRatio="none" role="img" aria-label={`Prices from ${formatWholeMoney(min, currency)} to ${formatWholeMoney(max, currency)}`}>
          {runs.map((r) => (
            <g key={r.from}>
              <path className="area" d={`${r.path}V100H${r.from}Z`} />
              <path className="line" d={r.path} vectorEffect="non-scaling-stroke" />
            </g>
          ))}
        </svg>
      </div>
      <ol aria-hidden>
        {months.map((m) => (
          <li key={m.at} style={{ left: `${(m.at / nights.length) * 100}%` }}>
            {m.name}
          </li>
        ))}
      </ol>
    </figure>
  );
}

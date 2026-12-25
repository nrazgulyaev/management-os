import { showDate } from "@/lib/display";
import type { AreaSignal } from "@/lib/market-signal/server/market-signal";
import type { BaliArea } from "@/lib/market-signal/areas-pure";

/**
 * Read-only external rental-demand signal for one Bali area.
 * Honest labelling: third-party, Telegram-derived, not our data, not prices
 * we can rely on. Empty states for disabled / no data / unmapped area.
 */
export function MarketSignalCard(props: {
  area: BaliArea | null;
  enabled: boolean;
  signal: AreaSignal | null;
  /** Projects/villa this card is about (display only). */
  context?: string;
}) {
  const { area, enabled, signal, context } = props;
  return (
    <section className="card p-4" data-testid="market-signal-card">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h3 className="text-[13px] font-semibold text-ink">
          Rental demand signal{area ? ` · ${area}` : ""}
        </h3>
        <span className="text-[11px] text-ink-3">External signal, not our data</span>
      </div>
      {context && <p className="text-[12px] text-ink-3 mt-1">{context}</p>}
      {!area ? (
        <p className="text-[13px] text-ink-3 mt-3">
          Could not match this location to a covered Bali area, so no signal is shown.
        </p>
      ) : !enabled ? (
        <p className="text-[13px] text-ink-3 mt-3">
          Not connected. Your administrator can turn on this optional market data.
        </p>
      ) : !signal ? (
        <p className="text-[13px] text-ink-3 mt-3">No snapshot stored for {area} yet. The feed refreshes daily.</p>
      ) : (
        <>
          <table className="data w-full text-[13px] mt-3">
            <tbody>
              {signal.metrics.slice(0, 8).map((m) => (
                <tr key={m.metric}>
                  <td className="text-ink-2">{m.metric.replace(/[._]+/g, " ")}</td>
                  <td className="num text-right">{new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(m.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11px] text-ink-3 mt-2">
            Fetched {showDate(signal.fetchedOn)}. Rental (long-stay) demand and asking rents scraped from public Telegram groups
            via Market Map: not sale prices, not transactions, may be stale. Use as a signal only.
          </p>
        </>
      )}
    </section>
  );
}

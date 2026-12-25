import { showDate } from "@/lib/display";
import Link from "next/link";
import type { CapitalLedgerEvent } from "@/features/investor-portal/investor-portal-queries";
import { usdShort } from "@/features/investor-portal/investor-home-math";

const CARD: React.CSSProperties = {
  background: "var(--t-paper)",
  borderRadius: 22,
  border: "1px solid var(--t-line)",
  padding: 24,
  minWidth: 0,
  flex: "1 1 320px",
};

/** Capital calls: the investor's drawdown events (the ledger records them once drawn). */
export function CapitalCalls({ ledger, undrawn }: { ledger: CapitalLedgerEvent[]; undrawn: bigint }) {
  const calls = ledger.filter((e) => e.eventType === "drawdown");
  return (
    <section aria-labelledby="inv-calls-h" style={CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <h2 id="inv-calls-h" className="tx-serif m-0 text-[28px]">Capital calls</h2>
        <Link
          href="/investor-portal/capital-calls"
          className="inline-flex items-center text-[14px] font-medium"
          style={{ color: "var(--t-accent)", minHeight: 44 }}
        >
          All calls
        </Link>
      </div>
      {calls.length === 0 ? (
        <p className="m-0 text-[14px]" style={{ color: "var(--t-ink-3)" }}>
          No capital has been called yet.
        </p>
      ) : (
        <ul className="m-0 p-0 list-none">
          {calls.map((k) => (
            <li
              key={k.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
              style={{ borderTop: "1px solid var(--t-line-soft)" }}
            >
              <div className="min-w-0">
                <div className="text-[15px] font-medium">{usdShort(k.amountUsdMinor)}</div>
                <div className="text-[13px]" style={{ color: "var(--t-ink-3)", overflowWrap: "anywhere" }}>
                  {k.projectName ?? "—"} · {showDate(k.date)}
                </div>
              </div>
              <span
                className="text-[12px] font-semibold rounded-full px-2.5 py-1"
                style={{ background: "var(--t-accent-weak)", color: "var(--t-accent)" }}
              >
                Drawn
              </span>
            </li>
          ))}
        </ul>
      )}
      {undrawn > 0n ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 py-3"
          style={{ borderTop: "1px solid var(--t-line-soft)" }}
        >
          <div className="min-w-0">
            <div className="text-[15px] font-medium">{usdShort(undrawn)} still to call</div>
            <div className="text-[13px]" style={{ color: "var(--t-ink-3)" }}>
              Remaining committed capital
            </div>
          </div>
          <span
            className="text-[12px] font-semibold rounded-full px-2.5 py-1"
            style={{ background: "var(--t-second-weak)", color: "#6B4A0A" }}
          >
            Undrawn
          </span>
        </div>
      ) : null}
    </section>
  );
}

/** Olive hero card linking to the quarterly brief; the sentence is derived from the NAV series. */
export function QuarterReportCard({ insight, quarterLabel }: { insight: string; quarterLabel: string | null }) {
  return (
    <section
      aria-labelledby="inv-report-h"
      className="tx-hero flex flex-col gap-3"
      style={{ borderRadius: 22, padding: 24, minWidth: 0, flex: "1 1 320px" }}
    >
      <div id="inv-report-h" className="text-[13px]" style={{ color: "#DDE3C8" }}>
        Quarterly report{quarterLabel ? ` · ${quarterLabel}` : ""}
      </div>
      <p className="tx-serif m-0 text-[26px] leading-[1.2]" style={{ color: "#fff" }}>
        {insight}
      </p>
      <Link
        href="/investor-portal/q4-brief"
        className="inline-flex items-center rounded-[12px] px-4 text-[14px] font-semibold self-start mt-auto"
        style={{ minHeight: 44, background: "#F4F3EA", color: "#2C3519" }}
      >
        Read the brief
      </Link>
    </section>
  );
}

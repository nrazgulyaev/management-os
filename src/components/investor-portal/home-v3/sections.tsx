/** Blocks of the investor overview and of "Your position". Presentational only. */
import Link from "next/link";
import { humanize, showDate } from "@/lib/display";
import { costBar, usdShort } from "@/features/investor-portal/investor-home-math";
import type { InvestorProjectCosts } from "@/features/investor-portal/investor-costs";
import type {
  CapitalLedgerEvent,
  DistributionRecord,
  InvestorConstructionRow,
  InvestorProjectInterest,
  NavSeriesPoint,
  QuarterNarrative,
  UpcomingCall,
} from "@/features/investor-portal/investor-portal-queries";
import { CardHead, DateTile, PhotoCard, ValueLine } from "@/components/portal/portal-blocks";

const FALLBACK_PHOTO = "/os/project-aerial.webp";

export function NavCard({ nav, navShare, changePct, href }: {
  nav: NavSeriesPoint[];
  navShare: bigint;
  changePct: number | null;
  href?: string;
}) {
  const last = nav[nav.length - 1];
  return (
    <section className="soft-card">
      <CardHead
        title={<>Value of your <em>share</em></>}
        note={last ? `By quarter, last valued on ${showDate(last.quarterEndDate)}` : "The first valuation comes at the end of the quarter"}
        href={href}
        link="All quarters"
      />
      <p className="rev-total">
        <b>{navShare > 0n ? usdShort(navShare) : "Not valued yet"}</b>
        {changePct !== null && (
          <span>{changePct >= 0 ? "up" : "down"} {Math.abs(changePct).toFixed(1)}% on the quarter before</span>
        )}
      </p>
      <ValueLine
        label="Value of your share by quarter"
        points={nav.slice(-8).map((p) => ({
          label: p.quarterLabel,
          value: Number(p.totalNavUsdMinor),
          display: usdShort(p.totalNavUsdMinor),
        }))}
      />
    </section>
  );
}

/** Money that is about to move: calls to pay and payouts already declared. */
export function ComingUp({ calls, payouts }: { calls: UpcomingCall[]; payouts: DistributionRecord[] }) {
  const rows = [
    ...calls.map((c) => ({
      key: `c${c.id}`, date: c.dueDate, late: c.overdue, sign: "", amount: c.amountUsdMinor, href: c.href,
      title: "Capital call", note: `${c.projectName ?? "All projects"}, ${c.overdue ? "was due" : "due"} ${showDate(c.dueDate)}`,
    })),
    ...payouts.map((d) => ({
      key: `d${d.distributionId}`, date: d.effectiveDate, late: false, sign: "+", amount: d.shareUsdMinor,
      href: d.allocated ? `/investor-portal/distributions/${d.distributionId}` : "/investor-portal/distributions",
      title: "Payout to you", note: `${d.projectName ?? "All projects"}, ${d.status === "executing" ? "being paid" : d.allocated ? "declared" : "declared, estimated share"}`,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <section className="soft-card">
      <CardHead title={<>Coming <em>up</em></>} note="Money to pay in and money on its way to you" href="/investor-portal/capital-calls" link="All calls" />
      {rows.length === 0 ? (
        <p className="empty-note">No calls to pay and no payouts declared.</p>
      ) : (
        <ul className="soft-list">
          {rows.slice(0, 5).map((r) => (
            <li key={r.key}>
              <Link href={r.href}>
                <DateTile iso={r.date} tone={r.late ? "danger" : undefined} />
                <span className="desk-main">
                  <span className="desk-title">{r.title}</span>
                  <span className="desk-note">{r.note}</span>
                </span>
                <span className="desk-sum">{r.sign}{usdShort(r.amount)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The quarter in the operator's words, on a photo. */
export function QuarterCard({ narrative, quarterLabel, photo, fallback }: {
  narrative: QuarterNarrative | null;
  quarterLabel: string | null;
  photo: string | null;
  fallback: string;
}) {
  const note = narrative?.notes[0];
  return (
    <Link
      href="/investor-portal/q4-brief"
      className="villa-shot quarter-shot"
      style={{ backgroundImage: `url(${JSON.stringify(photo ?? FALLBACK_PHOTO)})` }}
    >
      <span className="tagged">{quarterLabel ? `Quarter report, ${quarterLabel}` : "Quarter report"}</span>
      <span className="glass">
        <span className="line"><b>{note?.projectName ?? "Your portfolio"}</b></span>
        <span className="say">{note?.note ?? fallback}</span>
        <span className="line s"><span>Read the report</span></span>
      </span>
    </Link>
  );
}

export function ProjectCards({ interest, construction, costs }: {
  interest: InvestorProjectInterest[];
  construction: InvestorConstructionRow[];
  costs: InvestorProjectCosts[];
}) {
  if (interest.length === 0) return null;
  return (
    <section className="portal-section">
      <CardHead title={<>Your <em>projects</em></>} note="How far the build is and what you have in it" href="/investor-portal/construction" link="Build progress" />
      <div className="villa-grid">
        {interest.map((p, i) => {
          const site = construction.find((c) => c.projectId === p.projectId);
          const cost = costs.find((c) => c.projectId === p.projectId);
          const facts: [string, string][] = [
            ["Paid in", `${usdShort(p.drawnUsdMinor)} of ${usdShort(p.committedUsdMinor)}`],
          ];
          if (p.currentNavShareUsdMinor > 0n) facts.push(["Your share is worth", usdShort(p.currentNavShareUsdMinor)]);
          if (cost && cost.totals.budgeted > 0n) {
            facts.push(["Budget used", `${costBar(cost.totals).usedPct}% of ${usdShort(cost.totals.budgeted)}`]);
          }
          if (site?.handoverDate) facts.push(["Handover", showDate(site.handoverDate)]);
          return (
            <PhotoCard
              key={`${p.projectId}-${i}`}
              href="/investor-portal/construction"
              photo={site?.photoUrl ?? FALLBACK_PHOTO}
              badge={`You own ${p.ownershipPct.toFixed(1)}%`}
              title={p.projectName}
              value={site?.progressPct != null ? `${site.progressPct}% built` : undefined}
              pct={site?.progressPct}
              facts={facts}
            />
          );
        })}
      </div>
    </section>
  );
}

export function ActivityCard({ ledger }: { ledger: CapitalLedgerEvent[] }) {
  if (ledger.length === 0) return null;
  return (
    <section className="soft-card">
      <CardHead title={<>Recent <em>activity</em></>} note="Commitments, capital calls and payouts" href="/investor-portal/capital" link="Full ledger" />
      <ul className="soft-list pairs">
        {ledger.map((e, i) => (
          <li key={`${e.eventType}-${e.id}-${i}`}>
              <DateTile iso={e.date} />
              <span className="desk-main">
                <span className="desk-title">
                  {e.eventType === "drawdown" ? "Capital call" : e.eventType === "distribution" ? "Payout" : humanize(e.eventType)}
                </span>
                <span className="desk-note">{e.projectName ?? "All projects"}, {showDate(e.date)}</span>
              </span>
              <span className="desk-sum">{e.eventType === "distribution" ? "+" : ""}{usdShort(e.amountUsdMinor)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

import type { CSSProperties } from "react";
import { WorkCard } from "@/components/dashboard/work-page";
import { formatMoneyMinor } from "@/lib/money";
import { humanize } from "@/lib/display";
import type { OwnerStatementRow, StatementLineRow } from "@/features/finance/services";

type LineType = StatementLineRow["lineType"];

const GROUPS: { types: LineType[]; title: string }[] = [
  { types: ["revenue"], title: "Earned" },
  { types: ["fee"], title: "Platform and channel fees" },
  { types: ["tax"], title: "Taxes" },
  { types: ["expense"], title: "Villa costs" },
  { types: ["reserve"], title: "Put aside" },
  { types: ["management_fee"], title: "Management fee" },
  { types: ["adjustment", "payout"], title: "Corrections" },
];

const sum = (lines: StatementLineRow[]) => lines.reduce((total, l) => total + l.amountMinor, 0n);

/** One statement as a sheet: what came in, what went out by kind, what is left for the owner. */
export function StatementSheet({ statement, lines }: { statement: OwnerStatementRow; lines: StatementLineRow[] }) {
  const money = (v: bigint) => formatMoneyMinor(v, statement.currency);
  const groups = GROUPS.map((g) => ({ ...g, lines: lines.filter((l) => g.types.includes(l.lineType)) })).filter((g) => g.lines.length > 0);
  const earned = groups.filter((g) => sum(g.lines) > 0n).reduce((total, g) => total + sum(g.lines), 0n);
  const net = statement.netPayoutMinor;
  const share = (v: bigint) => Number(((v < 0n ? -v : v) * 1000n) / earned) / 10;
  const parts =
    earned > 0n && net > 0n
      ? [
          { title: "Owner", value: net, owner: true },
          ...groups.filter((g) => sum(g.lines) < 0n).map((g) => ({ title: g.title, value: sum(g.lines), owner: false })),
        ]
      : [];

  return (
    <WorkCard title="How the month adds up">
      {parts.length > 1 && (
        <div className="split-area" role="img" aria-label={parts.map((p) => `${p.title} ${share(p.value)}%`).join(", ")}>
          {parts.map((p, i) => (
            <div key={p.title} data-owner={p.owner || undefined} style={{ flexGrow: Math.max(share(p.value), 6), "--n": i } as CSSProperties}>
              <b>{Math.round(share(p.value))}%</b>
              <span>{p.title}</span>
            </div>
          ))}
        </div>
      )}
      {groups.length === 0 && <p className="case-none">No lines yet. Use “Count again” to collect them from the bookings and expenses of the month.</p>}
      {groups.map((g) => (
        <section key={g.title} className="sheet-part">
          <h3>
            {g.title}
            <b>{money(sum(g.lines))}</b>
          </h3>
          <ul className="money-lines">
            {g.lines.map((l) => (
              <li key={l.id}>
                <div>
                  <b>{l.description}</b>
                  {!l.ownerVisible && <small>{humanize(l.category)}, hidden from the owner</small>}
                </div>
                <span>{money(l.amountMinor)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="money-total" data-due={net < 0n || undefined}>
        <span>{net < 0n ? "The owner owes" : "Left for the owner"}</span>
        <b>{money(net < 0n ? -net : net)}</b>
      </p>
    </WorkCard>
  );
}

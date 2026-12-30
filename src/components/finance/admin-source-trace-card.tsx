import Link from "next/link";
import type { StatementLineRow } from "@/features/finance/services";
import { PART_WORDS, SOURCE_WORDS } from "@/features/statement-transparency/check-words";
import type { StatementSourceGroup, StatementSourceGroupLine } from "@/lib/db/schema/statement-transparency";
import { formatMoneyMinor } from "@/lib/money";

/** Staff only: every line of the statement by its part, and the record it was made from. */
export function StatementPart({ group, links, lines }: { group: StatementSourceGroup; links: StatementSourceGroupLine[]; lines: Map<string, StatementLineRow> }) {
  return (
    <details className="stmt-part">
      <summary>
        <b>{PART_WORDS[group.groupKey as keyof typeof PART_WORDS] ?? group.groupLabel}</b>
        <small>{links.length === 1 ? "1 line" : `${links.length} lines`}</small>
        <span>{formatMoneyMinor(group.netAmountMinor, group.currency)}</span>
      </summary>
      <ul className="money-lines">
        {links.map((l) => {
          const line = lines.get(l.statementLineId);
          const from = l.internalSourceTable ? (SOURCE_WORDS[l.internalSourceTable] ?? "Another record") : "Written by hand";
          return (
            <li key={l.id}>
              <div>
                <b>{line?.description || l.ownerVisibleLabel}</b>
                <small>
                  {l.internalSourceTable === "bookings" && l.internalSourceId ? <Link href={`/dashboard/bookings/${l.internalSourceId}`}>{from}</Link> : from}
                  {line && !line.ownerVisible ? ". The owner does not see it" : ""}
                </small>
              </div>
              {line && <span>{formatMoneyMinor(line.amountMinor, line.currency)}</span>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

import Link from "next/link";
import { amountSaid, kindName } from "@/features/utilities/words";
import { formatMoneyMinor } from "@/lib/money";
import { stayMoment } from "@/lib/stay-dates";

interface Row {
  id: string;
  utilityAccountId: string;
  utilityType: string | null;
  readingType: string;
  readingValue: number | null;
  balanceMinor: number | null;
  currency: string | null;
  readingAt: string;
  source: string;
  notes: string | null;
  place?: string;
}

const FROM: Record<string, string> = { field_check: "read on a round", import: "from a file", api: "sent by the meter" };

/** What meters showed. Without `place` it is the list on the page of one account. */
export function ReadingRows({ rows }: { rows: Row[] }) {
  return (
    <ul className={rows[0]?.place ? "money-lines ut-two" : "money-lines"}>
      {rows.map((r) => (
        <li key={r.id}>
          <div>
            <b>{r.place ? <Link href={`/dashboard/utilities/accounts/${r.utilityAccountId}`}>{`${kindName(r.utilityType)}, ${r.place}`}</Link> : stayMoment(r.readingAt)}</b>
            <small>{[r.place && stayMoment(r.readingAt), FROM[r.source], r.notes].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase())}</small>
          </div>
          <span>
            {r.balanceMinor !== null ? `${formatMoneyMinor(r.balanceMinor, r.currency ?? "IDR")}${r.readingType === "bill_amount" ? "" : " left"}` : r.readingValue !== null ? amountSaid(r.readingValue, r.utilityType) : "Checked"}
          </span>
        </li>
      ))}
    </ul>
  );
}

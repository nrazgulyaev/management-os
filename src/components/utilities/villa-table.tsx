import Link from "next/link";
import type { AccountNow } from "@/features/utilities/overview";
import { KIND_KEYS, kindName, usedMore } from "@/features/utilities/words";
import { formatMoneyMinor } from "@/lib/money";

/** What is worth a look in one account, or its usual cost when nothing is. */
function CellNote({ a }: { a: AccountNow }) {
  if (a.balance !== "ok") return <em data-tone={a.balance === "critical" ? "danger" : "warn"}>{a.balance === "critical" ? "Almost empty" : "Running low"}</em>;
  if (a.jump) return <em data-tone={a.jump.severity === "danger" ? "danger" : "warn"}>{usedMore(a.jump)}</em>;
  if (a.stale) return <em data-tone="warn">{a.readAt ? "Not read lately" : "Never read"}</em>;
  return a.tokenMeter && a.balanceMinor !== null ? <em>{formatMoneyMinor(a.balanceMinor, a.currency, { compact: true })} left</em> : null;
}

/** Places down, kinds across: one look shows which villa costs what and where something is wrong. */
export function VillaTable({ accounts, photos }: { accounts: AccountNow[]; photos: Record<string, string> }) {
  const kinds = KIND_KEYS.filter((k) => accounts.some((a) => a.utilityType === k));
  const places = new Map<string, AccountNow[]>();
  for (const a of accounts) {
    const key = a.villaId ?? `shared:${a.projectId ?? ""}`;
    places.set(key, [...(places.get(key) ?? []), a]);
  }
  const rows = [...places].sort(([x, a], [y, b]) => Number(x.startsWith("shared")) - Number(y.startsWith("shared")) || a[0]!.place.localeCompare(b[0]!.place));
  return (
    <div className="ut-table" role="region" aria-label="Accounts by villa" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th scope="col">Place</th>
            {kinds.map((k) => (
              <th key={k} scope="col">
                {kindName(k)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, list]) => {
            const first = list[0]!;
            const photo = first.villaId ? photos[first.villaId] : undefined;
            return (
              <tr key={key}>
                <th scope="row">
                  <span className="desk-thumb" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined} aria-hidden>
                    {!photo && (first.villaCode ?? "All")}
                  </span>
                  <span>
                    {first.villaId ? <Link href={`/dashboard/villas/${first.villaId}`}>{first.place}</Link> : first.place}
                    {!first.villaId && <small>Shared</small>}
                  </span>
                </th>
                {kinds.map((k) => (
                  <td key={k}>
                    {list
                      .filter((a) => a.utilityType === k)
                      .map((a) => (
                        <Link key={a.id} href={`/dashboard/utilities/accounts/${a.id}`}>
                          <b>{a.averageMonthlyCostMinor === null ? "Cost not set" : formatMoneyMinor(a.averageMonthlyCostMinor, a.currency)}</b>
                          <CellNote a={a} />
                        </Link>
                      ))}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

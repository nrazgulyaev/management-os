import Link from "next/link";
import { FigureStrip, StateDot, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { accountTrouble } from "@/components/utilities/account-rows";
import { sumsSaid } from "@/features/guest-services/service-words";
import { loadUtilities, sums, usual, type AccountNow } from "@/features/utilities/overview";
import { kindName } from "@/features/utilities/words";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Utilities by villa" };
export const dynamic = "force-dynamic";

const shareOf = (part: AccountNow[], all: AccountNow[]) => {
  const money = (list: AccountNow[]) => list.reduce((s, a) => s + (a.averageMonthlyCostMinor ?? 0), 0);
  // One number cannot hold two currencies, so there is no share then.
  return new Set(all.map((a) => a.currency)).size > 1 || money(all) === 0 ? null : money(part) / money(all);
};

export default async function UtilitiesByVilla() {
  const { accounts, photos } = await loadUtilities(1);
  const places = new Map<string, AccountNow[]>();
  for (const a of accounts) places.set(a.villaId ?? `shared:${a.projectId ?? ""}`, [...(places.get(a.villaId ?? `shared:${a.projectId ?? ""}`) ?? []), a]);
  const cost = (list: AccountNow[]) => list.reduce((s, a) => s + (a.averageMonthlyCostMinor ?? 0), 0);
  const rows = [...places].sort(([, a], [, b]) => cost(b) - cost(a));
  const billed = accounts.flatMap((a) => a.thisMonth);
  const top = rows[0];

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/utilities", label: "Utilities" }} title="Costs by villa" lead="The most expensive place comes first." />
      {!top ? (
        <WorkEmpty photo="villa-courtyard" title="No accounts yet" actions={<Link href="/dashboard/utilities/accounts/new" className="btn btn-primary">Add the first account</Link>}>
          Add the electricity, water and internet of each villa to see what each of them costs.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Usual month", value: sumsSaid(usual(accounts)), sub: `${rows.length} ${rows.length === 1 ? "place" : "places"}` }}
            rest={[
              { label: "Bills this month", value: billed.length === 0 ? "None yet" : sumsSaid(sums(billed)), sub: billed.length === 1 ? "1 bill" : `${billed.length} bills` },
              { label: "Costs most", value: top[1][0]!.place, sub: sumsSaid(usual(top[1])) },
            ]}
          />
          <div className="ut-places">
            {rows.map(([key, list]) => {
              const first = list[0]!;
              const photo = first.villaId ? photos[first.villaId] : undefined;
              const share = shareOf(list, accounts);
              const month = list.flatMap((a) => a.thisMonth);
              return (
                <section key={key} className="ut-place">
                  <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
                    <h2>{first.villaId ? <Link href={`/dashboard/villas/${first.villaId}`}>{first.place}</Link> : first.place}</h2>
                    <p>{first.villaId ? first.villaCode : "Shared by the complex"}</p>
                  </div>
                    <div className="sum">
                      <b>{usual(list).length === 0 ? "Cost not set" : sumsSaid(usual(list))}</b>
                      <span>{[share !== null && share > 0 && `${Math.round(share * 100)}% of all costs`, month.length > 0 && `${sumsSaid(sums(month))} billed this month`].filter(Boolean).join(", ") || "Add the usual cost to its accounts"}</span>
                    </div>
                    <ul className="money-lines">
                      {list.map((a) => {
                        const bad = accountTrouble(a);
                        return (
                          <li key={a.id}>
                            <div>
                              <b>
                                <Link href={`/dashboard/utilities/accounts/${a.id}`}>{kindName(a.utilityType)}</Link>
                              </b>
                              <small>{bad ? <StateDot tone={bad.tone}>{bad.label}</StateDot> : (a.providerName ?? "")}</small>
                            </div>
                            <span>{a.averageMonthlyCostMinor === null ? "No usual cost" : formatMoneyMinor(a.averageMonthlyCostMinor, a.currency)}</span>
                          </li>
                        );
                      })}
                    </ul>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

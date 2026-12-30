import Link from "next/link";
import { redirect } from "next/navigation";
import { StateDot, WorkCard, WorkHead, WorkLinks, type Tone } from "@/components/dashboard/work-page";
import { AddStaffButton, ItemButton, PriceButton, RemoveItemButton, RulesButton, VillaDatesButton, type ItemFormValue } from "@/components/finance/service-charge-forms";
import { requireOrgId } from "@/features/auth/require-org";
import { expenseTypeName } from "@/features/expenses/expense-types";
import { monthName, readMonth } from "@/features/finance/month-pure";
import type { BillItem } from "@/features/service-charge/bill-pure";
import { CHARGE, PRICED, SERVES, UTILITY, UTILITY_KEYS, type ItemCharge, type PricedSource } from "@/features/service-charge/kinds";
import { itemsOf, listComplexes, pricesIn, pricesOf, settingsOf, staffElsewhere, staffOf, villasOf } from "@/features/service-charge/queries";
import { requireDb } from "@/lib/db/client";
import { minorToDecimal } from "@/lib/development/construction-money/cost-control-pure";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "What is in the service charge" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/finance/service-charge";
const TONE: Record<ItemCharge, Tone> = { included: "ok", extra: "warn", off: "quiet" };
const plain = (minor: bigint | null) => (minor === null ? "" : minorToDecimal(minor).replace(/\.00$/, ""));

function how(i: BillItem, currency: string, person?: string): string {
  const often = i.everyMonths === 1 ? "every month" : `every ${i.everyMonths} months from ${monthName(i.firstMonth!)}`;
  const parts: string[] = [];
  if (i.source === "staff") parts.push(`${person ?? "Someone"}, salary from the payroll`);
  if (i.source === "meter") parts.push(`${SERVES[i.meterServes!]} meters × the price of a unit`);
  if (i.source === "costs") parts.push(i.expenseTypes.length ? `Shared expenses: ${i.expenseTypes.map((t) => expenseTypeName(t).toLowerCase()).join(", ")}` : "All other shared expenses of the complex");
  if (i.source in PRICED) parts.push(i.amountMinor === null ? "No price yet" : `${formatMoneyMinor(i.amountMinor, currency)} ${PRICED[i.source as PricedSource].toLowerCase()}, ${often}`);
  if (i.sharePercent < 100) parts.push(`${i.sharePercent}% paid here`);
  if (i.source !== "per_villa" && i.source !== "per_ac") parts.push(i.split === "area" ? "Split by square metres" : "Split equally");
  if (i.charge === "extra") parts.push(i.extraVillaIds.length === 1 ? "1 villa ordered it" : `${i.extraVillaIds.length} villas ordered it`);
  return parts.join(". ");
}

export default async function ServiceChargeSettingsPage({ searchParams }: { searchParams: Promise<{ complex?: string; month?: string }> }) {
  const sp = await searchParams;
  const organizationId = await requireOrgId();
  const month = readMonth(sp.month, baliDate().slice(0, 7));
  const complexes = (await listComplexes(organizationId)).filter((c) => c.setUp);
  const complex = complexes.find((c) => c.id === sp.complex) ?? complexes[0];
  if (!complex) redirect(PATH);
  const db = requireDb();
  const [settings, items, prices, villas, people, elsewhere] = await Promise.all([
    settingsOf(db, organizationId, complex.id),
    itemsOf(db, organizationId, complex.id),
    pricesOf(db, organizationId, complex.id),
    villasOf(db, organizationId, complex.id, month),
    staffOf(organizationId),
    staffElsewhere(db, organizationId, complex.id),
  ]);
  if (!settings) redirect(PATH);
  const now = pricesIn(prices, month);
  const money = (minor: bigint) => formatMoneyMinor(minor, settings.currency);
  const villaOpts = villas.map((v) => ({ id: v.id, label: v.code }));
  const free = people.filter((p) => p.active && !items.some((i) => i.staffId === p.id)).map((p) => ({ id: p.id, name: p.name, role: p.role, elsewhere: elsewhere[p.id] ?? 0 }));
  const value = (i: BillItem): ItemFormValue => ({ id: i.id, name: i.name, source: i.source, charge: i.charge, split: i.split, sharePercent: String(i.sharePercent), amount: plain(i.amountMinor), everyMonths: i.everyMonths, firstMonth: i.firstMonth?.slice(0, 7) ?? "", expenseTypes: i.expenseTypes, extraVillaIds: i.extraVillaIds });
  const area = villas.reduce((s, v) => s + (v.areaSqm ?? 0), 0);

  const group = (title: string, list: BillItem[], aside?: React.ReactNode, note?: string) => (
    <WorkCard title={title} count={list.length} aside={aside} note={note}>
      {list.length === 0 ? (
        <p className="empty-note">Nobody yet. Add the guard, the cleaners, the gardener and the concierge from the payroll.</p>
      ) : (
        <ul className="sc-plain">
          {list.map((i) => (
            <li key={i.id}>
              <span>
                {i.name}
                <small>{how(i, settings.currency, people.find((p) => p.id === i.staffId)?.name)}</small>
              </span>
              <StateDot tone={TONE[i.charge]}>{CHARGE[i.charge]}</StateDot>
              <span className="do">
                <ItemButton projectId={complex.id} item={value(i)} villas={villaOpts} month={month} label="Change" className="fin-link" />
                <RemoveItemButton projectId={complex.id} id={i.id} name={i.name} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </WorkCard>
  );

  return (
    <div className="work">
      <WorkHead crumb={{ href: `${PATH}?complex=${complex.id}&month=${month}`, label: "Service charge" }} title="What is in the charge" lead="Changes apply to bills that are not issued yet." />
      {complexes.length > 1 && (
        <div className="work-tools">
          <nav className="work-seg" aria-label="Complex">
            {complexes.map((c) => (
              <Link key={c.id} href={`${PATH}/settings?complex=${c.id}&month=${month}`} aria-current={c.id === complex.id ? "page" : undefined}>
                {c.name}
              </Link>
            ))}
          </nav>
        </div>
      )}

      <section className="sc-base">
        <div>
          <strong>{settings.cleaningsPerWeek}</strong>
          <p>
            full cleanings a week with fresh linen in every villa
            <small>{settings.extraCleaningMinor === null ? "The price of one more cleaning is not set" : `One more cleaning costs ${money(settings.extraCleaningMinor)}`}</small>
          </p>
        </div>
        <div>
          <strong>{settings.laundryKgMinor === null ? "?" : money(settings.laundryKgMinor).replace(/^IDR\s/, "")}</strong>
          <p>
            {settings.currency} for a kilogram of laundry
            <small>{settings.laundryName ?? (settings.laundryBy === "own" ? "Our own laundry" : "A laundry supplier")}. Each villa pays for the weight of its own linen</small>
          </p>
        </div>
        <RulesButton projectId={complex.id} rules={{ cleaningsPerWeek: String(settings.cleaningsPerWeek), extraCleaning: plain(settings.extraCleaningMinor), laundryBy: settings.laundryBy, laundryName: settings.laundryName ?? "", laundryKg: plain(settings.laundryKgMinor) }} />
      </section>

      {group("People", items.filter((i) => i.source === "staff"), <AddStaffButton projectId={complex.id} people={free} />)}
      {group("Everything else", items.filter((i) => i.source !== "staff"), <ItemButton projectId={complex.id} villas={villaOpts} month={month} label="Add an item" className="btn btn-secondary" />, "Items marked “Not decided” are not charged to anyone.")}

      <WorkCard id="prices" title="Price of a unit" note="Used for the meters of common areas, the office and every villa.">
        <ul className="sc-prices">
          {UTILITY_KEYS.map((u) => (
            <li key={u} data-off={!now[u] || undefined}>
              <span>{UTILITY[u].name}</span>
              <b>{now[u] ? money(now[u]!) : "Not set"}</b>
              <small>
                per {UTILITY[u].unit}
                {now[u] && `, since ${monthName(prices.find((p) => p.utility === u && p.fromMonth.slice(0, 7) <= month)!.fromMonth)}`}
              </small>
              <PriceButton projectId={complex.id} utility={u} price={plain(now[u] ?? null)} month={month} />
            </li>
          ))}
        </ul>
      </WorkCard>

      <WorkCard id="villas" title="Villas" count={villas.length} note="The area and the air conditioners are kept on the villa itself.">
        <div className="fin-scroll">
          <table className="fin-table">
            <thead>
              <tr>
                <th scope="col">Villa</th>
                <th scope="col">Built area</th>
                <th scope="col">Part</th>
                <th scope="col">Air conditioners</th>
                <th scope="col">Pays</th>
                <th scope="col" aria-label="Change" />
              </tr>
            </thead>
            <tbody>
              {villas.map((v) => (
                <tr key={v.id}>
                  <th scope="row">{v.code}</th>
                  <td data-left={v.areaSqm === null || undefined}>{v.areaSqm === null ? "Not entered" : `${v.areaSqm.toLocaleString("en-US")} m²`}</td>
                  <td>{v.areaSqm === null || area === 0 ? "" : `${((v.areaSqm / area) * 100).toFixed(1)}%`}</td>
                  <td>{v.acUnits ?? "Not entered"}</td>
                  <td>{v.from || v.to ? [v.from && `from ${stayDay(v.from)} ${v.from.slice(0, 4)}`, v.to && `to ${stayDay(v.to)} ${v.to.slice(0, 4)}`].filter(Boolean).join(" ") : "Always"}</td>
                  <td>
                    <Link className="fin-link sc-edit" href={`/dashboard/villas/${v.id}/edit`}>
                      Edit villa
                    </Link>
                    <VillaDatesButton projectId={complex.id} villa={{ id: v.id, code: v.code, from: v.from ?? "", to: v.to ?? "" }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </WorkCard>
      <WorkLinks label="More" links={[{ href: `/dashboard/utilities/month?complex=${complex.id}&month=${month}`, label: "Meters and laundry" }, { href: "/dashboard/payroll", label: "Payroll" }]} />
    </div>
  );
}

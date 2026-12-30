import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DateTile, FigureStrip, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { RevenueLine } from "@/components/dashboard/overview-v3/overview-top";
import { currenciesOf, ledgerMonth, type LedgerRow } from "@/features/finance/ledger-pure";
import { addMonths, monthName, readMonth } from "@/features/finance/month-pure";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { formatMoneyMinor } from "@/lib/money";
import { VoidLineButton } from "./void-line-button";

export type LedgerSearch = Partial<Record<"month" | "currency" | "kind" | "place" | "all", string>>;
const SHOWN = 25;

/** One month of income or of fees: how much, for what, where, and every line. */
export async function LedgerMonth({ path, search, rows, today, words, kindName, voidKind, empty }: {
  path: string;
  search: LedgerSearch;
  rows: LedgerRow[];
  today: string;
  words: { total: string; list: string; kinds: string; none: string; chart: string };
  kindName: (key: string) => string;
  /** Leave out when the person may not change the accounts. */
  voidKind?: "revenue" | "fee";
  empty: { title: string; text: string; action?: React.ReactNode };
}) {
  if (rows.length === 0) {
    return (
      <WorkEmpty photo="villa-pool-2" title={empty.title} actions={empty.action}>
        {empty.text}
      </WorkEmpty>
    );
  }
  const month = readMonth(search.month, today.slice(0, 7));
  const near = rows.filter((r) => r.date.startsWith(month));
  const currencies = currenciesOf(near.length > 0 ? near : rows);
  const currency = currencies.find((c) => c === search.currency) ?? currencies[0]!;
  const m = ledgerMonth(rows, month, currency);
  const short = (minor: bigint) => formatMoneyMinor(minor, currency, { compact: true });
  const bare = (minor: bigint) => short(minor).replace(/^IDR\s/, "");
  const photos = await getVillaHeroUrls([...new Set(m.list.flatMap((r) => r.villaId ?? []))]).catch((): Record<string, string> => ({}));
  const villaOf = (place: string) => m.list.find((r) => r.place === place)?.villaId ?? "";
  const href = (part: LedgerSearch) => {
    const q = new URLSearchParams(Object.entries({ month, currency: search.currency, kind: search.kind, place: search.place, ...part }).filter((e): e is [string, string] => Boolean(e[1])));
    return `${path}?${q}`;
  };
  const list = m.list.filter((r) => (!search.kind || r.kind === search.kind) && (!search.place || r.place === search.place));
  const shown = search.all ? list : list.slice(0, SHOWN);
  const top = m.byKind[0] && m.byKind[0].amountMinor > 0n ? Number(m.byKind[0].amountMinor) : 1;

  return (
    <>
      <div className="work-tools">
        <nav className="work-step fin-step" aria-label="Month">
          <Link href={href({ month: addMonths(month, -1), kind: "", place: "" })} aria-label="Previous month">
            <ChevronLeft width={18} height={18} aria-hidden />
          </Link>
          <Link href={path} title="Go to this month">
            {monthName(month)}
          </Link>
          <Link href={href({ month: addMonths(month, 1), kind: "", place: "" })} aria-label="Next month">
            <ChevronRight width={18} height={18} aria-hidden />
          </Link>
        </nav>
        {currencies.length > 1 && (
          <nav className="work-seg" aria-label="Currency">
            {currencies.map((c) => (
              <Link key={c} href={href({ currency: c, kind: "", place: "" })} aria-current={c === currency ? "page" : undefined}>
                {c}
              </Link>
            ))}
          </nav>
        )}
      </div>

      <FigureStrip lead={{ label: `${words.total} in ${monthName(month)}`, value: bare(m.totalMinor), sub: `${currency}. ${m.beforeMinor === 0n ? "Nothing the month before" : `${short(m.beforeMinor)} the month before`}` }}>
        <RevenueLine data={m.months.map((x) => ({ label: monthName(x.month, "short"), value: Math.max(0, Number(x.amountMinor)), display: x.amountMinor === 0n ? "" : bare(x.amountMinor) }))} ariaLabel={words.chart} topLabel="most" />
      </FigureStrip>

      {m.list.length === 0 ? (
        <WorkCard title={words.list}>
          <p className="case-none">
            {words.none} in {monthName(month)}.
          </p>
        </WorkCard>
      ) : (
        <>
          <div className="work-main">
            <WorkCard title={words.kinds}>
              <ul className="cost-bars tall">
                {m.byKind.map((k) => (
                  <li key={k.key} data-on={search.kind === k.key || undefined}>
                    <Link href={href({ kind: search.kind === k.key ? "" : k.key })} scroll={false}>
                      <u style={{ width: `${Math.max(1.5, (Number(k.amountMinor) / top) * 100)}%` }} aria-hidden />
                      <span>{kindName(k.key)}</span>
                      <b>{short(k.amountMinor)}</b>
                    </Link>
                  </li>
                ))}
              </ul>
            </WorkCard>
            <WorkCard title="Where">
              <ul className="stays brief">
                {m.byPlace.slice(0, 8).map((p) => (
                  <li key={p.key}>
                    <VillaThumb url={photos[villaOf(p.key)]} code={villaOf(p.key) ? p.key : "All"} />
                    <div className="who">
                      <Link href={href({ place: search.place === p.key ? "" : p.key })} scroll={false}>
                        {p.key}
                      </Link>
                      <small>{p.count === 1 ? "1 record" : `${p.count} records`}</small>
                    </div>
                    <span className="sum">{short(p.amountMinor)}</span>
                  </li>
                ))}
              </ul>
            </WorkCard>
          </div>
          <WorkCard
            title={words.list}
            count={list.length}
            aside={
              (search.kind || search.place) && (
                <div className="fin-picked">
                  {[search.kind && kindName(search.kind), search.place].filter(Boolean).join(", ")}
                  <Link href={href({ kind: "", place: "" })} scroll={false}>
                    Show all
                  </Link>
                </div>
              )
            }
          >
            <ul className="stays costs kept">
              {shown.map((r) => (
                <li key={r.id}>
                  <DateTile iso={r.date} />
                  <div className="who">
                    <b>{r.description}</b>
                    <small>{r.place}</small>
                  </div>
                  <span className="said">{kindName(r.kind)}</span>
                  <span className="sum">{formatMoneyMinor(r.amountMinor, r.currency)}</span>
                  {voidKind && (
                    <span className="do">
                      <VoidLineButton kind={voidKind} id={r.id} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {list.length > shown.length && (
              <p className="work-more">
                {shown.length} of {list.length}
                <Link href={href({ all: "1" })} scroll={false} className="btn btn-secondary btn-sm">
                  Show all
                </Link>
              </p>
            )}
          </WorkCard>
        </>
      )}
    </>
  );
}

import Link from "next/link";
import { DateTile, FigureStrip, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { LedgerAddButton } from "@/components/finance/ledger-form";
import { ledgerPlaces } from "@/components/finance/ledger-places";
import { VoidLineButton } from "@/components/finance/void-line-button";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { currenciesOf, reservePlaces, signedMove } from "@/features/finance/ledger-pure";
import { RESERVE_MOVES, reserveKind } from "@/features/finance/ledger-words";
import { listReserveMovements } from "@/features/finance/services";
import { getStatementSettings } from "@/features/finance/statement-settings";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listOwners } from "@/features/owners/services";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Reserves" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/finance/reserves";
const SHOWN = 25;

export default async function ReservesPage({ searchParams }: { searchParams: Promise<{ currency?: string; place?: string; all?: string }> }) {
  const [sp, rows, places, owners, settings, me] = await Promise.all([searchParams, listReserveMovements(), ledgerPlaces(), listOwners(), getStatementSettings(), getCurrentUserContext()]);
  const canWrite = hasPermission(me, "finance.write");
  const add = canWrite && <LedgerAddButton ledger="reserve" {...places} owners={owners.map((o) => ({ id: o.id, label: o.displayName }))} />;
  const moves = rows.map((r) => ({ id: r.id, place: r.villaCode ?? r.projectName ?? "No place", villaId: r.villaId, kind: r.reserveType, move: r.movementType, amountMinor: r.amountMinor, currency: r.currency, date: r.movementDate, description: r.description }));
  const currencies = currenciesOf(moves);
  const currency = currencies.find((c) => c === sp.currency) ?? currencies[0] ?? "IDR";
  const mine = moves.filter((m) => m.currency === currency);
  const now = reservePlaces(mine);
  const money = (minor: bigint, compact = false) => formatMoneyMinor(minor, currency, { compact });
  const total = now.reduce((s, p) => s + p.totalMinor, 0n);
  const year = places.today.slice(0, 4);
  const thisYear = mine.filter((m) => m.date.startsWith(year));
  const sum = (move: string) => thisYear.reduce((s, m) => (m.move === move ? s + m.amountMinor : s), 0n);
  const photos = await getVillaHeroUrls(now.flatMap((p) => p.villaId ?? [])).catch((): Record<string, string> => ({}));
  const list = mine.filter((m) => !sp.place || m.place === sp.place);
  const shown = sp.all ? list : list.slice(0, SHOWN);
  const href = (part: { currency?: string; place?: string; all?: string }) => `${PATH}?${new URLSearchParams(Object.entries({ currency: sp.currency, place: sp.place, ...part }).filter((e): e is [string, string] => Boolean(e[1])))}`;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Reserves"
        lead={
          settings.reserveMode === "ledger" ? (
            "Money put aside for renovation, furniture and surprises. What you write for a villa goes into the statement of its owner."
          ) : (
            <>
              Money put aside for renovation, furniture and surprises. {settings.reserveMode === "formula" && settings.reservePct > 0 ? `Owner statements hold back ${settings.reservePct}% of income by themselves; records made here do not change them.` : "Nothing here changes owner statements."}{" "}
              <Link href="/dashboard/finance/statement-settings">Change this</Link>
            </>
          )
        }
        actions={add}
      />
      {moves.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nothing is put aside yet" actions={add}>
          Write down what you keep for a villa or a complex. You will see how much there is for each and what it was spent on.
        </WorkEmpty>
      ) : (
        <>
          {currencies.length > 1 && (
            <div className="work-tools">
              <nav className="work-seg" aria-label="Currency">
                {currencies.map((c) => (
                  <Link key={c} href={href({ currency: c, place: "" })} aria-current={c === currency ? "page" : undefined}>
                    {c}
                  </Link>
                ))}
              </nav>
            </div>
          )}
          <FigureStrip
            lead={{ label: "Put aside now", value: money(total, true), sub: now.length === 1 ? "In 1 place" : `In ${now.length} places` }}
            rest={[
              { label: `Added in ${year}`, value: money(sum("contribution"), true) },
              { label: `Used in ${year}`, value: money(sum("release"), true) },
            ]}
          />
          <WorkCard title="Place by place" count={now.length}>
            <ul className="stays reserves">
              {now.map((p) => (
                <li key={p.place}>
                  <VillaThumb url={photos[p.villaId ?? ""]} code={p.villaId ? p.place : "All"} />
                  <div className="who">
                    <Link href={href({ place: sp.place === p.place ? "" : p.place })} scroll={false}>
                      {p.place}
                    </Link>
                    <small>Changed {stayDay(p.last)}</small>
                  </div>
                  <div className="for">{p.kinds.map((k) => (
                    <span key={k.kind}>
                      {reserveKind(k.kind)} <b>{money(k.amountMinor, true)}</b>
                    </span>
                  ))}</div>
                  <span className="sum" data-tone={p.totalMinor < 0n ? "danger" : undefined}>{money(p.totalMinor)}</span>
                </li>
              ))}
            </ul>
          </WorkCard>
          <WorkCard
            title="Records"
            count={list.length}
            aside={
              sp.place && (
                <div className="fin-picked">
                  {sp.place}
                  <Link href={href({ place: "" })} scroll={false}>
                    Show all
                  </Link>
                </div>
              )
            }
          >
            <ul className="stays costs kept">
              {shown.map((m) => (
                <li key={m.id}>
                  <DateTile iso={m.date} />
                  <div className="who">
                    <b>{m.description}</b>
                    <small>
                      {m.place}, {reserveKind(m.kind).toLowerCase()}
                    </small>
                  </div>
                  <span className="said">{RESERVE_MOVES[m.move]}</span>
                  <span className="sum">{money(signedMove(m))}</span>
                  {canWrite && (
                    <span className="do">
                      <VoidLineButton kind="reserve" id={m.id} />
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
    </div>
  );
}

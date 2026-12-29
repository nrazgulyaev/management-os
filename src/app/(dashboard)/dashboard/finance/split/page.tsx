import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { addMonths, monthName, readMonth } from "@/features/finance/month-pure";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { splitRows, splitTotals, type SplitTotal } from "@/features/owner-taxes/pure";
import { splitStatements } from "@/features/owner-taxes/queries";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Owners and us" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/finance/split";
const PARTS = [
  { key: "ownerMinor", part: "net", label: "Owner" },
  { key: "oursMinor", part: "management_fee", label: "Us" },
  { key: "platformMinor", part: "fee", label: "Booking platforms" },
  { key: "costsMinor", part: "expense", label: "Costs of the villa" },
  { key: "taxMinor", part: "tax", label: "Taxes" },
  { key: "reserveMinor", part: "reserve", label: "Reserve" },
] as const;

const percent = (part: bigint, of: bigint) => (of > 0n && part > 0n ? Number((part * 1000n) / of) / 10 : 0);

function Bar({ t }: { t: SplitTotal }) {
  return (
    <div aria-hidden>
      {PARTS.filter((p) => t[p.key] > 0n).map((p) => (
        <i key={p.key} data-part={p.part} style={{ flexGrow: percent(t[p.key], t.incomeMinor) }} />
      ))}
    </div>
  );
}

export default async function SplitPage({ searchParams }: { searchParams: Promise<{ month?: string; year?: string; currency?: string }> }) {
  const sp = await searchParams;
  const last = addMonths(baliDate().slice(0, 7), -1);
  const year = /^20\d{2}$/.test(sp.year ?? "") ? sp.year! : null;
  const month = readMonth(sp.month, last);
  const from = year ? `${year}-01` : month;
  const to = year ? `${Number(year) + 1}-01` : addMonths(month, 1);
  const name = year ?? monthName(month);
  const rows = splitRows(await splitStatements(await requireOrgId(), `${from}-01`, `${to}-01`));
  const totals = splitTotals(rows);
  const total = totals.find((t) => t.currency === sp.currency) ?? totals[0];
  const shown = rows.filter((r) => r.currency === total?.currency);
  const photos = await getVillaHeroUrls([...new Set(shown.flatMap((r) => (r.villaId ? [r.villaId] : [])))]).catch((): Record<string, string> => ({}));

  const when = year ? `year=${year}` : `month=${month}`;
  const step = (n: number) => (year ? `${PATH}?year=${Number(year) + n}` : `${PATH}?month=${addMonths(month, n)}`);
  const cur = total?.currency ?? "IDR";
  const short = (minor: bigint) => formatMoneyMinor(minor, cur, { compact: true });
  const left = (r: { ownerMinor: bigint; paidMinor: bigint }) => (r.ownerMinor > r.paidMinor ? r.ownerMinor - r.paidMinor : 0n);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance", label: "Finance" }} title="Owners and us" lead="How the income of each villa was divided: what goes to the owner, what we earn, and what fees, costs and taxes took. Taken from the owner statements." />
      <DbStatusNotice />
      <div className="work-tools">
        <nav className="work-step fin-step" aria-label="Period">
          <Link href={step(-1)} aria-label="Earlier">
            <ChevronLeft width={18} height={18} aria-hidden />
          </Link>
          <Link href={PATH} title="Go to the last month">
            {name}
          </Link>
          <Link href={step(1)} aria-label="Later">
            <ChevronRight width={18} height={18} aria-hidden />
          </Link>
        </nav>
        <nav className="work-seg" aria-label="Month or year">
          <Link href={`${PATH}?month=${year ? (last.startsWith(year) ? last : `${year}-12`) : month}`} aria-current={year ? undefined : "page"}>
            Month
          </Link>
          <Link href={`${PATH}?year=${year ?? month.slice(0, 4)}`} aria-current={year ? "page" : undefined}>
            Year
          </Link>
          {totals.length > 1 &&
            totals.map((t) => (
              <Link key={t.currency} href={`${PATH}?${when}&currency=${t.currency}`} aria-current={t.currency === cur ? "page" : undefined}>
                {t.currency}
              </Link>
            ))}
        </nav>
      </div>

      {!total ? (
        <WorkEmpty
          photo="villa-pool"
          title={`No statements for ${name}`}
          actions={
            <Link href="/dashboard/finance" className="btn btn-primary">
              Create statements
            </Link>
          }
        >
          The shares come from owner statements. Create them for the month, and this page shows who gets what for every villa.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: `To owners for ${name}`, value: short(total.ownerMinor).replace(/^IDR\s/, ""), sub: `${cur}. ${Math.round(percent(total.ownerMinor, total.incomeMinor))}% of the income` }}
            rest={[
              { label: "We earned", value: short(total.oursMinor), sub: `${Math.round(percent(total.oursMinor, total.incomeMinor))}% of the income` },
              { label: "Taxes", value: short(total.taxMinor), sub: total.taxMinor === 0n ? "none in the statements" : `${Math.round(percent(total.taxMinor, total.incomeMinor))}% of the income` },
              { label: "Still to pay owners", value: short(shown.reduce((s, r) => s + left(r), 0n)), sub: `${short(total.paidMinor)} paid` },
            ]}
          />
          <WorkCard title={`Where ${short(total.incomeMinor)} of income went`} note={total.drafts > 0 ? `${total.drafts} of ${total.statements} statements are not approved yet, so the figures may change.` : undefined}>
            <figure className="split-bar fin-wide">
              <Bar t={total} />
              <ul>
                {PARTS.filter((p) => total[p.key] !== 0n).map((p) => (
                  <li key={p.key}>
                    <i data-part={p.part} aria-hidden />
                    <span>
                      {p.label}
                      <b>{short(total[p.key])}</b>
                    </span>
                  </li>
                ))}
              </ul>
            </figure>
          </WorkCard>
          <WorkCard title="By villa" count={shown.length}>
            <ul className="stays shares">
              {shown.map((r) => (
                <li key={r.key}>
                  <VillaThumb url={r.villaId ? photos[r.villaId] : undefined} code={r.villaCode ?? "All"} />
                  <div className="who">
                    <Link href={`/dashboard/owners/${r.ownerId}`}>{r.ownerName}</Link>
                    <small>{[r.villaCode ?? "All villas", `income ${short(r.incomeMinor)}`].join(" · ")}</small>
                  </div>
                  <figure className="split-bar">
                    <Bar t={r} />
                  </figure>
                  <dl>
                    <div>
                      <dt>Owner</dt>
                      <dd>{short(r.ownerMinor)}</dd>
                    </div>
                    <div>
                      <dt>Us</dt>
                      <dd>{short(r.oursMinor)}</dd>
                    </div>
                    <div>
                      <dt>Taxes</dt>
                      <dd>{short(r.taxMinor)}</dd>
                    </div>
                  </dl>
                  {r.ownerMinor < 0n ? (
                    <StateDot tone="danger">Owner owes us</StateDot>
                  ) : left(r) === 0n ? (
                    <StateDot tone="ok">Paid out</StateDot>
                  ) : (
                    <StateDot tone={r.drafts ? "quiet" : "warn"}>{r.paidMinor > 0n ? `${short(left(r))} left` : r.drafts ? "Not approved" : "Not paid out"}</StateDot>
                  )}
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}
      <WorkLinks
        label="More about shares"
        links={[
          { href: "/dashboard/finance/statements", label: "Owner statements" },
          { href: "/dashboard/finance/owner-terms", label: "Owner schemes" },
          { href: "/dashboard/finance/management-pnl", label: "Management P&L" },
          { href: `/dashboard/finance/reports?${when}`, label: "Download as a report" },
        ]}
      />
    </div>
  );
}

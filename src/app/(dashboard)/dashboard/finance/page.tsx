import Link from "next/link";
import { StateDot, VillaThumb, FigureStrip, WorkCard, WorkEmpty, WorkLinks, DateTile } from "@/components/dashboard/work-page";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { RevenueLine } from "@/components/dashboard/overview-v3/overview-top";
import { STATEMENT_STATE, isStatementCancelled, isStatementOut } from "@/components/finance/statement-words";
import {
  listOwnerStatementsLive,
  getOwnerStatementDetail,
  getFinanceKpis,
  type RealStatementDetail,
} from "@/features/finance/finance-cabinet-queries";
import { listPayoutLines } from "@/features/finance/services";
import { showTotals } from "@/features/finance/totals";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { GenerateForPeriodForm, StatementCardActions } from "./_statement-actions";
import { requireCabinetAccess } from "@/features/keystone/access";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { formatMoneyMinor } from "@/lib/money";
import { humanize, showDate } from "@/lib/display";
import { baliDate, stayDay } from "@/lib/stay-dates";

/**
 * Finance home: what owners get for the last month, the statement to deal
 * with next, and the payouts still to make. Statements move draft, approved,
 * sent; "Email to owner" sends the PDF and marks the statement as sent.
 */

export const metadata = { title: "Finance · Owner statements" };
export const dynamic = "force-dynamic";

const monthName = (iso: string, month: "long" | "short" = "long") =>
  new Date(`${iso.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-US", {
    month,
    ...(month === "long" ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });

function monthsBack(iso: string, n: number): string {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1 - n, 1)).toISOString().slice(0, 10);
}

const LINE_WORDS: Record<string, string> = {
  revenue: "Income",
  fee: "Channel fees",
  management_fee: "Management fee",
  expense: "Expenses",
  tax: "Taxes",
  reserve: "Reserve",
  adjustment: "Adjustments",
  payout: "Paid out",
};

/** One statement in full: the net, where the income went, every line. */
function StatementSheet({ detail, photo }: { detail: RealStatementDetail; photo?: string }) {
  const state = STATEMENT_STATE[detail.status] ?? { tone: "quiet" as const, words: String(humanize(detail.status)) };
  const show = (minor: bigint) => formatMoneyMinor(minor, detail.currency);

  // Income split into what the owner keeps and what each kind of cost took.
  const costs = new Map<string, bigint>();
  let income = 0n;
  for (const l of detail.lines) {
    if (l.amountIdrMinor >= 0n) income += l.amountIdrMinor;
    else costs.set(l.lineType, (costs.get(l.lineType) ?? 0n) - l.amountIdrMinor);
  }
  const net = detail.netToOwnerIdrMinor;
  const parts =
    income > 0n && net > 0n
      ? [{ key: "net", label: "Owner", minor: net }, ...[...costs].map(([key, minor]) => ({ key, label: LINE_WORDS[key] ?? String(humanize(key)), minor }))]
      : [];
  const share = (minor: bigint) => Number((minor * 1000n) / (income || 1n)) / 10;

  return (
    <section className="work-card sheet">
      <div className="top">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <span className="glass">
            <b>{detail.villaCode ?? "All villas"}</b>
            {detail.monthLabel}
          </span>
        </div>
        <div className="net">
          <StateDot tone={state.tone}>{state.words}</StateDot>
          <h2>
            <Link href={`/dashboard/finance/statements/${detail.id}`}>{detail.ownerName}</Link>
          </h2>
          <strong>{show(net)}</strong>
          <p>
            Net to the owner
            {detail.currency !== "USD" && detail.netToOwnerUsdMinor > 0n && <>, about {formatMoneyMinor(detail.netToOwnerUsdMinor, "USD")}</>}
          </p>
          <div className="acts">
            <StatementCardActions key={detail.id} id={detail.id} status={detail.status} sentToEmail={detail.sentToEmail} />
            <Link href={`/api/finance/statements/${detail.id}/pdf`} className="btn btn-secondary" target="_blank">
              Download PDF
            </Link>
          </div>
        </div>
      </div>

      {parts.length > 1 && (
        <figure className="split-bar">
          <figcaption>Where {show(income)} of income went</figcaption>
          <div aria-hidden>
            {parts.map((p) => (
              <i key={p.key} data-part={p.key} style={{ flexGrow: share(p.minor) }} />
            ))}
          </div>
          <ul>
            {parts.map((p) => (
              <li key={p.key}>
                <i data-part={p.key} aria-hidden />
                {p.label} <b>{Math.round(share(p.minor))}%</b>
              </li>
            ))}
          </ul>
        </figure>
      )}

      <ul className="lines">
        {detail.lines.map((l) => (
          <li key={l.id}>
            <span>{l.description}</span>
            <b data-in={l.amountIdrMinor >= 0n ? "" : undefined}>{formatMoneyMinor(l.amountIdrMinor, detail.currency, { signDisplay: "always" })}</b>
          </li>
        ))}
      </ul>
      <p className="foot">
        {[
          detail.statementCode,
          `management fee ${Math.round(detail.commissionPct * 10) / 10}%`,
          detail.approvedAt ? `approved ${showDate(detail.approvedAt)}` : null,
          detail.sentAt ? `sent ${showDate(detail.sentAt)}${detail.sentToEmail ? ` to ${detail.sentToEmail}` : ""}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </section>
  );
}

interface FinancePageProps {
  searchParams: Promise<{ id?: string; period?: string }>;
}

export default async function FinancePage({ searchParams }: FinancePageProps) {
  const { allowed } = await requireCabinetAccess("finance");
  if (!allowed) return <CabinetGate cabinet="Finance" />;
  const sp = await searchParams;
  const today = baliDate();
  const [statements, kpis, lines] = await Promise.all([
    listOwnerStatementsLive({ limit: 200 }).catch(() => []),
    getFinanceKpis().catch(() => null),
    listPayoutLines().catch(() => []),
  ]);

  const drafts = statements.filter((s) => STATEMENT_STATE[s.status]?.words === "To approve");
  const toSend = statements.filter((s) => s.status === "approved");
  const disputed = statements.filter((s) => s.status === "disputed");
  const waiting = [...disputed, ...drafts, ...toSend];

  // Opened by hand, else the next one to deal with, else the newest.
  const selectedId = sp.id ?? drafts[0]?.id ?? toSend[0]?.id ?? statements[0]?.id ?? null;
  const shownWaiting = waiting.filter((s) => s.id !== selectedId).slice(0, 6);
  const villaIds = [...statements.filter((s) => s.id === selectedId), ...shownWaiting].flatMap((s) => (s.villaId ? [s.villaId] : []));
  const [detail, photos] = await Promise.all([
    selectedId ? getOwnerStatementDetail(selectedId).catch(() => null) : null,
    getVillaHeroUrls([...new Set(villaIds)]).catch((): Record<string, string> => ({})),
  ]);

  // The newest month with statements, and the five before it.
  const currency = statements[0]?.currency ?? "IDR";
  const live = statements.filter((s) => !isStatementCancelled(s.status) && s.currency === currency);
  const newest = live.find((s) => s.periodMonth)?.periodMonth?.slice(0, 7);
  const ofMonth = (ym: string) => live.filter((s) => s.periodMonth?.slice(0, 7) === ym);
  const current = newest ? ofMonth(newest) : [];
  const out = current.filter((s) => isStatementOut(s.status)).length;
  const line = newest
    ? Array.from({ length: 6 }, (_, i) => {
        const iso = monthsBack(`${newest}-01`, 5 - i);
        const net = ofMonth(iso.slice(0, 7)).reduce((sum, s) => sum + s.netToOwnerIdrMinor, 0n);
        return { label: monthName(iso, "short"), value: Number(net), display: net === 0n ? "" : formatMoneyMinor(net, currency, { compact: true }).replace(/^IDR\s/, "") };
      })
    : [];

  // Any of the last six months can be generated, not only those that have statements already.
  const periods = [
    ...new Set([
      ...Array.from({ length: 6 }, (_, i) => monthsBack(today, i)),
      ...statements.flatMap((s) => (s.periodMonth ? [`${s.periodMonth.slice(0, 7)}-01`] : [])),
    ]),
  ].sort((a, b) => b.localeCompare(a));
  const generate = (
    <GenerateForPeriodForm>
      <select name="period" key={sp.period} defaultValue={sp.period ?? monthsBack(today, 1)} className="desk-pick" aria-label="Month">
        {periods.map((p) => (
          <option key={p} value={p}>
            {monthName(p)}
            {p === monthsBack(today, 0) ? ", so far" : ""}
          </option>
        ))}
      </select>
      <button className="btn btn-primary" type="submit">
        Create statements
      </button>
    </GenerateForPeriodForm>
  );

  const toPay = lines
    .filter((l) => l.status === "pending" || l.status === "approved" || l.status === "failed")
    .sort((a, b) => (a.scheduledFor ?? "9999").localeCompare(b.scheduledFor ?? "9999"));

  return (
    <div className="role-home work">
      <PortalHeading
        photo="villa-hillside"
        title="Finance"
        lead="Statements for villa owners and the payouts that follow them."
        actions={statements.length > 0 ? generate : undefined}
      >
        {statements.length > 0 && (
          <>
            <GlassStat label="To approve" value={drafts.length} />
            <GlassStat label="To send" value={toSend.length} />
            <GlassStat label="Disputed" value={disputed.length} />
            {kpis && kpis.statementsPendingCount > 0 && <GlassStat label={`Due for ${monthName(today).split(" ")[0]}`} value={kpis.statementsPendingCount} />}
          </>
        )}
      </PortalHeading>

      {statements.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="No owner statements yet" actions={generate}>
          Choose a month with bookings. Every owner gets a statement per villa: income, fees, expenses and the amount to pay. You check it, approve it and email it as a PDF.
        </WorkEmpty>
      ) : (
        newest && (
          <FigureStrip
            lead={{
              label: `To owners for ${monthName(`${newest}-01`)}`,
              value: formatMoneyMinor(
                current.reduce((sum, s) => sum + s.netToOwnerIdrMinor, 0n),
                currency,
                { compact: true },
              ).replace(/^IDR\s/, ""),
              share: current.length > 0 ? out / current.length : 0,
              sub: `${currency}. ${out} of ${current.length} statements sent`,
            }}
          >
            <RevenueLine data={line} ariaLabel="Net amount for owners by month" />
          </FigureStrip>
        )
      )}

      {detail && (
        <div className="work-main">
          <StatementSheet detail={detail} photo={detail.villaId ? photos[detail.villaId] : undefined} />
          <div className="work-side">
            <WorkCard title="Waiting for you" count={waiting.filter((s) => s.id !== selectedId).length} aside={<Link href="/dashboard/finance/statements">All statements</Link>}>
              {shownWaiting.length === 0 ? (
                <p className="empty-note">No other statement needs you.</p>
              ) : (
                <ul className="stays brief">
                  {shownWaiting.map((s) => (
                    <li key={s.id}>
                      <VillaThumb url={s.villaId ? photos[s.villaId] : undefined} code={s.villaCode} />
                      <div className="who">
                        <Link href={`/dashboard/finance?id=${s.id}`} scroll={false}>
                          {s.ownerName}
                        </Link>
                        <small>
                          {[s.villaCode, formatMoneyMinor(s.netToOwnerIdrMinor, s.currency, { compact: true })].filter(Boolean).join(" · ")}
                        </small>
                      </div>
                      <StateDot tone={STATEMENT_STATE[s.status]?.tone ?? "quiet"}>{STATEMENT_STATE[s.status]?.words ?? s.status}</StateDot>
                    </li>
                  ))}
                </ul>
              )}
            </WorkCard>
            <WorkCard id="payments" title="To pay out" count={toPay.length} aside={<Link href="/dashboard/finance/payouts">All payouts</Link>}>
              {toPay.length === 0 ? (
                <p className="empty-note">Nothing to pay right now.</p>
              ) : (
                <>
                  <p className="work-total">{showTotals(toPay)}</p>
                  <ul className="stays brief dates">
                    {toPay.slice(0, 4).map((l) => (
                      <li key={l.id}>
                        {l.scheduledFor ? <DateTile iso={l.scheduledFor} tone={l.status === "failed" ? "danger" : undefined} /> : <span className="desk-date">No date</span>}
                        <div className="who">
                          <b>{l.ownerName}</b>
                          <small>{formatMoneyMinor(l.amountMinor, l.currency, { compact: true })}</small>
                        </div>
                        <StateDot tone={l.status === "failed" ? "danger" : l.status === "approved" ? "warn" : "quiet"}>
                          {l.status === "failed" ? "Failed" : l.status === "approved" ? "Approved" : l.scheduledFor && l.scheduledFor < today ? `Since ${stayDay(l.scheduledFor)}` : "Planned"}
                        </StateDot>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </WorkCard>
          </div>
        </div>
      )}

      <WorkLinks
        label="More in finance"
        links={[
          { href: "/dashboard/finance/reports", label: "Financial reports" },
          { href: "/dashboard/finance/expenses", label: "Expenses" },
          { href: "/dashboard/finance/revenue", label: "Other income" },
          { href: "/dashboard/finance/fees", label: "Fees" },
          { href: "/dashboard/finance/reserves", label: "Reserves" },
          { href: "/dashboard/finance/taxes", label: "Taxes" },
          { href: "/dashboard/finance/split", label: "Owners and us" },
          { href: "/dashboard/finance/pools", label: "Rental pools" },
          { href: "/dashboard/finance/owner-terms", label: "Owner schemes" },
          { href: "/dashboard/finance/management-pnl", label: "Our profit" },
          { href: "/dashboard/payroll", label: "Payroll" },
          { href: "/dashboard/finance/periods", label: "Months" },
          { href: "/dashboard/finance/statement-settings", label: "Statement settings" },
        ]}
      />
    </div>
  );
}

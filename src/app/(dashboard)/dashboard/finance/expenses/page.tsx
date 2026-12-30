import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DbStatusNotice } from "@/components/admin/db-status";
import { DateTile, FigureStrip, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { RevenueLine } from "@/components/dashboard/overview-v3/overview-top";
import { ExpenseAddButton } from "@/components/finance/expense-add-button";
import { VoidLineButton } from "@/components/finance/void-line-button";
import { requireOrgId } from "@/features/auth/require-org";
import { analyseExpenses } from "@/features/expenses/analysis-pure";
import { BEARERS, expenseTypeName, type Bearer } from "@/features/expenses/expense-types";
import { listPools } from "@/features/villa-pools/queries";
import { listExpenses, sheetProjects, sheetVillas } from "@/features/expenses/queries";
import { addMonths, monthName, readMonth } from "@/features/finance/month-pure";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Expenses" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/finance/expenses";
const SHOWN = 25;
/** Colours of the split bar are named after the parts of a statement. */
const BEARER_PART: Record<Bearer, string> = { owner: "net", pool: "expense", shared: "fee", company: "management_fee" };

type Search = Partial<Record<"month" | "currency" | "kind" | "villa" | "all", string>>;

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const today = baliDate();
  const thisMonth = today.slice(0, 7);
  const month = readMonth(sp.month, thisMonth);
  const organizationId = await requireOrgId();
  const [rows, villas, projects, pools] = await Promise.all([
    listExpenses(organizationId, `${addMonths(month, -5)}-01`, `${addMonths(month, 1)}-01`),
    sheetVillas(organizationId),
    sheetProjects(organizationId),
    listPools(organizationId),
  ]);
  const ofMonth = rows.filter((r) => r.date.startsWith(month));

  // Rupiah and dollars are never added up: one currency at a time, the busiest first.
  const count = new Map<string, number>();
  for (const r of ofMonth.length ? ofMonth : rows) count.set(r.currency, (count.get(r.currency) ?? 0) + 1);
  const currencies = [...count].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const currency = currencies.find((c) => c === sp.currency) ?? currencies[0] ?? "IDR";
  const money = (minor: bigint) => formatMoneyMinor(minor, currency);
  const short = (minor: bigint) => formatMoneyMinor(minor, currency, { compact: true });

  const a = analyseExpenses(rows, month, currency);
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({}));
  const photoOf = (code: string | null) => photos[villas.find((v) => v.code === code)?.id ?? ""];

  const href = (part: Search) => {
    const q = new URLSearchParams(Object.entries({ month, currency: sp.currency, kind: sp.kind, villa: sp.villa, ...part }).filter((e): e is [string, string] => Boolean(e[1])));
    return `${PATH}?${q}`;
  };
  const list = ofMonth.filter((r) => r.currency === currency && (!sp.kind || r.type === sp.kind) && (!sp.villa || (r.villaCode ?? "none") === sp.villa));
  const shown = sp.all ? list : list.slice(0, SHOWN);

  const diff = a.usualMinor ? Number(((a.totalMinor - a.usualMinor) * 100n) / a.usualMinor) : null;
  const compare =
    diff === null
      ? "Nothing to compare with yet"
      : Math.abs(diff) < 5
        ? "About the same as usual"
        : `${Math.abs(diff)}% ${diff > 0 ? "more" : "less"} than usual, ${short(a.usualMinor!)}`;
  const changed = new Map(a.changes.map((c) => [c.type, c]));

  const load = (
    <Link href={`${PATH}/import`} className="btn btn-secondary">
      Load from Google Sheets or a file
    </Link>
  );
  const add = (
    <ExpenseAddButton
      today={today}
      villas={villas.map((v) => ({ id: v.id, label: [v.code, v.name].filter(Boolean).join(" · ") }))}
      projects={projects.map((p) => ({ id: p.id, label: p.name }))}
      pools={pools.map((p) => ({ id: p.id, label: `${p.name}, ${p.projectName}` }))}
    />
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Expenses"
        lead="What was spent on the villas and who pays for it. Costs an owner pays go into that owner's statement."
        actions={
          <>
            {load}
            {add}
          </>
        }
      />
      <DbStatusNotice />

      <div className="work-tools">
        <nav className="work-step fin-step" aria-label="Month">
          <Link href={href({ month: addMonths(month, -1), kind: "", villa: "" })} aria-label="Previous month">
            <ChevronLeft width={18} height={18} aria-hidden />
          </Link>
          <Link href={PATH} title="Go to this month">
            {monthName(month)}
          </Link>
          <Link href={href({ month: addMonths(month, 1), kind: "", villa: "" })} aria-label="Next month">
            <ChevronRight width={18} height={18} aria-hidden />
          </Link>
        </nav>
        {currencies.length > 1 && (
          <nav className="work-seg" aria-label="Currency">
            {currencies.map((c) => (
              <Link key={c} href={href({ currency: c, kind: "", villa: "" })} aria-current={c === currency ? "page" : undefined}>
                {c}
              </Link>
            ))}
          </nav>
        )}
      </div>

      {rows.length === 0 ? (
        <WorkEmpty
          photo="villa-pool-2"
          title={month === thisMonth ? "No expenses yet" : `No expenses up to ${monthName(month)}`}
          actions={load}
        >
          Add a cost by hand, or give the link to the Google Sheet where you already keep them. You will see what the money went on, for which villa, and what grew.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip lead={{ label: `Spent in ${monthName(month)}`, value: short(a.totalMinor).replace(/^IDR\s/, ""), sub: `${currency}. ${compare}` }}>
            <RevenueLine data={a.months.map((m) => ({ label: monthName(m.month, "short"), value: Number(m.amountMinor), display: m.amountMinor === 0n ? "" : short(m.amountMinor).replace(/^IDR\s/, "") }))} ariaLabel="Expenses by month" topLabel="most" />
          </FigureStrip>

          {ofMonth.length > 0 && (
            <div className="work-main">
              <WorkCard title="What it went on" note={changed.size > 0 ? "Marked: noticeably more than in the three months before." : undefined}>
                <ul className="cost-bars">
                  {a.byType.map((s) => {
                    const grew = changed.get(s.key);
                    return (
                      <li key={s.key} data-on={sp.kind === s.key || undefined}>
                        <Link href={href({ kind: sp.kind === s.key ? "" : s.key })} scroll={false}>
                          <u style={{ width: `${Math.max(1.5, (s.share / (a.byType[0]!.share || 1)) * 100)}%` }} aria-hidden />
                          <span>{expenseTypeName(s.key)}</span>
                          {grew && <em>usually {short(grew.usualMinor)}</em>}
                          <b>{short(s.amountMinor)}</b>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </WorkCard>
              <div className="work-side">
                <WorkCard title="Who pays">
                  <figure className="split-bar fin-split">
                    <div aria-hidden>
                      {a.byBearer.map((s) => (
                        <i key={s.key} data-part={BEARER_PART[s.key as Bearer]} style={{ flexGrow: s.share * 100 }} />
                      ))}
                    </div>
                    <ul>
                      {a.byBearer.map((s) => (
                        <li key={s.key}>
                          <i data-part={BEARER_PART[s.key as Bearer]} aria-hidden />
                          {BEARERS[s.key as Bearer]} <b>{short(s.amountMinor)}</b>
                        </li>
                      ))}
                    </ul>
                  </figure>
                </WorkCard>
                <WorkCard title="By villa">
                  <ul className="stays brief">
                    {a.byVilla.slice(0, 8).map((s) => (
                      <li key={s.key || "none"}>
                        <VillaThumb url={photoOf(s.key)} code={s.key || "All"} />
                        <div className="who">
                          <Link href={href({ villa: s.key || "none" })} scroll={false}>
                            {s.key || "No villa"}
                          </Link>
                          <small>{s.count === 1 ? "1 cost" : `${s.count} costs`}</small>
                        </div>
                        <span className="sum">{short(s.amountMinor)}</span>
                      </li>
                    ))}
                  </ul>
                </WorkCard>
              </div>
            </div>
          )}

          <WorkCard
            id="list"
            title="All costs"
            count={list.length}
            aside={
              (sp.kind || sp.villa) && (
                <div className="fin-picked">
                  {[sp.kind && expenseTypeName(sp.kind), sp.villa && (sp.villa === "none" ? "No villa" : sp.villa)].filter(Boolean).join(", ")}
                  <Link href={href({ kind: "", villa: "" })} scroll={false}>
                    Show all
                  </Link>
                </div>
              )
            }
          >
            {list.length === 0 && <p className="empty-note">Nothing was spent in {monthName(month)}.</p>}
            <ul className="stays costs">
              {shown.map((r) => (
                <li key={r.id}>
                  <DateTile iso={r.date} />
                  <div className="who">
                    <b>{r.description}</b>
                    <small>
                      {[expenseTypeName(r.type), r.villaCode ?? r.poolName ?? r.projectName, r.fromSheet ? "from a sheet" : r.fromPayroll ? "from payroll" : null].filter(Boolean).join(" · ")}
                    </small>
                  </div>
                  <span className="said">{BEARERS[r.bearer]}</span>
                  <span className="sum">{money(r.amountMinor)}</span>
                  <span className="do"><VoidLineButton kind="expense" id={r.id} /></span>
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

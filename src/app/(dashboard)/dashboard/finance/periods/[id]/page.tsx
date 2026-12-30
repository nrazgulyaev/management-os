import Link from "next/link";
import { notFound } from "next/navigation";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { MonthSteps } from "@/components/finance/month-forms";
import { STATEMENT_STATE } from "@/components/finance/statement-words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getStatementPeriodById, listOwnerStatements } from "@/features/finance/services";
import { showTotals } from "@/features/finance/totals";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { MONTH_STATE, leftToDo, liveStatements, sentOf } from "../_month";

export const metadata = { title: "Month" };
export const dynamic = "force-dynamic";

export default async function PeriodDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [period, all, me] = await Promise.all([getStatementPeriodById(id), listOwnerStatements(), getCurrentUserContext()]);
  if (!period) notFound();
  const list = liveStatements(all, id);
  const sent = sentOf(list);
  const left = leftToDo(list);
  const photos = await getVillaHeroUrls(list.flatMap((s) => s.villaId ?? [])).catch((): Record<string, string> => ({}));
  const over = period.periodEnd < baliDate();
  const isOpen = period.status === "open" || period.status === "closing";
  const day = (at: string) => stayDay(baliDate(new Date(at)));

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance/periods", label: "Months" }}
        title={period.label}
        lead={
          !isOpen
            ? `${MONTH_STATE[period.status].words}${period.closedAt ? `, closed on ${day(period.closedAt)}` : ""}. Its income and costs can no longer be changed.`
            : over
              ? left
                ? `${left}. Close the month after that.`
                : "Close the month once nothing more needs to be written into it."
              : "The month is still running."
        }
        actions={hasPermission(me, "finance.close_period") && (over || !isOpen) && <MonthSteps id={id} month={period.label} status={period.status} left={left} />}
      />
      {list.length > 0 && (
        <FigureStrip
          lead={{ label: "Owners get", value: showTotals(list.map((s) => ({ amountMinor: s.netPayoutMinor, currency: s.currency }))) }}
          rest={[
            { label: "Statements", value: String(list.length) },
            { label: "Sent to owners", value: `${sent} of ${list.length}` },
          ]}
        />
      )}
      <WorkCard title="Statements of owners" count={list.length} aside={isOpen && <Link href="/dashboard/finance/statements">All statements</Link>}>
        {list.length === 0 ? (
          <p className="case-none">No statements were made for this month{over || !isOpen ? "." : " yet. They are made when it ends."}</p>
        ) : (
          <ul className="stays month-stmts">
            {list.map((s) => {
              const state = s.ownerState === "disputed" ? STATEMENT_STATE.disputed : STATEMENT_STATE[s.status];
              return (
                <li key={s.id}>
                  <VillaThumb url={photos[s.villaId ?? ""]} code={s.villaCode ?? "All"} />
                  <div className="who">
                    <Link href={`/dashboard/finance/statements/${s.id}`}>{s.ownerName}</Link>
                    <small>{s.villaCode ?? s.projectName ?? "All villas"}</small>
                  </div>
                  <StateDot tone={state?.tone ?? "quiet"}>{state?.words ?? s.status}</StateDot>
                  <span className="sum">{formatMoneyMinor(s.netPayoutMinor, s.currency)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

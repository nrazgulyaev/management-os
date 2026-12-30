import Link from "next/link";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { EndFeeButton, FeeRuleAddButton } from "@/components/finance/fee-rule-forms";
import { ledgerPlaces } from "@/components/finance/ledger-places";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { FEE_MODELS } from "@/features/finance/ledger-words";
import { monthName } from "@/features/finance/month-pure";
import { listManagementFeeRules, type ManagementFeeRuleRow } from "@/features/finance/services";
import { getStatementSettings } from "@/features/finance/statement-settings";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Management fee" };
export const dynamic = "force-dynamic";

export default async function FeeRulesPage() {
  const [rules, places, settings, me] = await Promise.all([listManagementFeeRules(), ledgerPlaces(), getStatementSettings(), getCurrentUserContext()]);
  const canWrite = hasPermission(me, "finance.write");
  const month = places.today.slice(0, 7);
  const { villas, projects } = places;
  const add = canWrite && <FeeRuleAddButton month={month} currency={settings.statementCurrency} villas={villas} projects={projects} />;
  const names = new Map([...villas, ...projects].map((p) => [p.id, p.label]));
  // From the narrowest to the widest: the first one that fits a villa is the one that counts.
  const width = (r: ManagementFeeRuleRow) => (r.villaId ? 0 : r.projectId ? 1 : 2);
  const over = (r: ManagementFeeRuleRow) => r.status !== "active" || Boolean(r.endsOn && r.endsOn < `${month}-01`);
  const now = rules.filter((r) => !over(r) && r.startsOn.slice(0, 7) <= month).sort((a, b) => width(a) - width(b));
  const later = rules.filter((r) => !over(r) && r.startsOn.slice(0, 7) > month);
  const past = rules.filter(over);
  const counts = settings.includeManagementFee && settings.mgmtMode === "ledger";

  const list = (rows: ManagementFeeRuleRow[], live = true) => (
    <ul className="fin-rules fee-list">
      {rows.map((r) => {
        const how = FEE_MODELS[r.feeModel as keyof typeof FEE_MODELS];
        return (
          <li key={r.id}>
            <b>{r.feePercent !== null ? `${r.feePercent}%` : r.fixedAmountMinor !== null ? formatMoneyMinor(r.fixedAmountMinor, r.currency ?? settings.statementCurrency, { compact: true }) : "?"}</b>
            <span>
              {names.get(r.villaId ?? r.projectId ?? "") ?? "Everyone"}
              <small>
                {r.ruleName}. {how ?? "Statements cannot count this kind of fee, end it and add a new one"}. From {monthName(r.startsOn)}
                {r.endsOn ? ` to ${monthName(r.endsOn)}` : ""}
              </small>
            </span>
            {live && canWrite && <EndFeeButton id={r.id} name={r.ruleName} starts={r.startsOn} month={month} />}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Management fee"
        lead={
          counts ? (
            "What we take from the owner each month. The fee of one villa goes first, then the fee of its complex, then the general one."
          ) : (
            <>
              A separate fee for a villa or a complex. {settings.includeManagementFee && settings.mgmtMode === "formula" ? `Statements now take the usual fee, ${settings.mgmtPct}% unless the owner has other terms, so nothing here counts yet.` : "Statements now take no management fee, so nothing here counts yet."}{" "}
              <Link href="/dashboard/finance/statement-settings">Change this</Link>
            </>
          )
        }
        actions={add}
      />
      {rules.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="No separate fees" actions={add}>
          Add one when a villa or a complex pays a fee of its own.
        </WorkEmpty>
      ) : (
        <>
          <WorkCard title={`In ${monthName(month)}`} count={now.length}>
            {now.length > 0 ? list(now) : <p className="case-none">No separate fee this month.</p>}
          </WorkCard>
          {later.length > 0 && (
            <WorkCard title="Starts later" count={later.length}>
              {list(later)}
            </WorkCard>
          )}
          {past.length > 0 && (
            <details className="work-group">
              <summary>
                Ended <span>{past.length}</span>
              </summary>
              {list(past, false)}
            </details>
          )}
        </>
      )}
    </div>
  );
}

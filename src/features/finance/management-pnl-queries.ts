import "server-only";
import { sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { addMonths } from "./month-pure";

/**
 * What our own company earned and spent. Earned: our fee in the owner statements and the
 * cleanings we charged to rental pools above the norm. Spent: expenses that only we carry
 * (cost_bearer = management), salaries from payroll among them. Neither side is in what an
 * owner gets. Rupiah only; lines in other currencies are counted, not converted.
 */
export interface ProfitLine {
  key: string;
  label: string;
  note: string;
  amountMinor: bigint;
}
export interface ProfitMonth {
  month: string;
  earnedMinor: bigint;
  spentMinor: bigint;
}
export interface OurProfit {
  fees: ProfitLine[];
  cleanings: ProfitLine[];
  salaries: ProfitLine[];
  costs: ProfitLine[];
  /** Statements of the month that are not approved yet. */
  drafts: number;
  statements: number;
  otherCurrencies: number;
  months: ProfitMonth[];
}

const live = sql`s.status not in ('voided', 'cancelled') and s.owner_state <> 'superseded'`;
/** expense_lines has no company of its own: it is the one of its villa, complex or payroll run. */
const expenses = sql`
  expense_lines e
  left join villas v on v.id = e.villa_id
  left join projects pv on pv.id = v.project_id
  left join projects pp on pp.id = e.project_id
  left join payroll_runs pr on pr.id = e.payroll_run_id`;
const expenseOrg = sql`coalesce(pv.organization_id, pp.organization_id, pr.organization_id)`;
const ours = sql`e.status = 'posted' and e.cost_bearer = 'management'`;
/** What owners paid through an issued service charge is not our cost. */
const carried = sql`(e.amount_minor - coalesce((select sum(x.charged_minor) from service_charge_run_expenses x join service_charge_runs r on r.id = x.run_id and r.cancelled_at is null where x.expense_line_id = e.id), 0))`;
const cleaned = sql`e.status = 'posted' and e.import_key like 'pool:clean:%'`;

export async function ourProfit(organizationId: string, month: string): Promise<OurProfit> {
  const db = requireDb();
  const from = `${addMonths(month, -5)}-01`;
  const start = `${month}-01`;
  const end = `${addMonths(month, 1)}-01`;
  const [fees, cleanings, spent, other, trend] = await Promise.all([
    db.execute(sql`
      select s.id::text as id, coalesce(vi.unit_code, 'All villas') as villa, o.display_name as owner, s.management_fee_minor::text as fee,
             s.status in ('draft', 'pending_approval', 'issued') as draft
        from owner_statements s join owners o on o.id = s.owner_id left join villas vi on vi.id = s.villa_id
       where s.organization_id = ${organizationId}::uuid and s.period_month = ${start}::date and s.currency = 'IDR' and ${live}
       order by s.management_fee_minor desc`),
    db.execute(sql`
      select e.id::text as id, vp.name, e.description, e.amount_minor::text as amount
        from ${expenses} join villa_pools vp on vp.id = e.villa_pool_id
       where ${expenseOrg} = ${organizationId}::uuid and ${cleaned} and e.currency = 'IDR' and e.expense_date >= ${start}::date and e.expense_date < ${end}::date`),
    db.execute(sql`
      select e.payroll_run_id is not null as salary, coalesce(st.full_name, e.expense_type) as label, coalesce(st.role_label, '') as role,
             sum(${carried})::text as amount, count(*)::int as n
        from ${expenses} left join staff st on st.id = e.staff_id
       where ${expenseOrg} = ${organizationId}::uuid and ${ours} and e.currency = 'IDR' and e.expense_date >= ${start}::date and e.expense_date < ${end}::date
       group by 1, 2, 3 having sum(${carried}) <> 0 order by sum(${carried}) desc`),
    db.execute(sql`
      select ((select count(*) from ${expenses} where ${expenseOrg} = ${organizationId}::uuid and ${ours} and e.currency <> 'IDR' and e.expense_date >= ${start}::date and e.expense_date < ${end}::date)
            + (select count(*) from owner_statements s where s.organization_id = ${organizationId}::uuid and s.period_month = ${start}::date and s.currency <> 'IDR' and ${live}))::int as n`),
    db.execute(sql`
      select to_char(m, 'YYYY-MM') as month, sum(earned)::text as earned, sum(spent)::text as spent from (
        select s.period_month::date as m, s.management_fee_minor as earned, 0::bigint as spent from owner_statements s
         where s.organization_id = ${organizationId}::uuid and s.currency = 'IDR' and ${live} and s.period_month >= ${from}::date and s.period_month < ${end}::date
        union all
        select date_trunc('month', e.expense_date)::date, case when e.cost_bearer = 'management' then 0 else e.amount_minor end, case when e.cost_bearer = 'management' then ${carried} else 0 end
          from ${expenses}
         where ${expenseOrg} = ${organizationId}::uuid and ((${ours}) or (${cleaned})) and e.currency = 'IDR' and e.expense_date >= ${from}::date and e.expense_date < ${end}::date
      ) x group by 1`),
  ]);
  const feeRows = rowsOf<{ id: string; villa: string; owner: string; fee: string; draft: boolean }>(fees);
  const spentRows = rowsOf<{ salary: boolean; label: string; role: string; amount: string; n: number }>(spent).map((r) => ({ ...r, amountMinor: BigInt(r.amount) }));
  const byMonth = new Map(rowsOf<{ month: string; earned: string; spent: string }>(trend).map((r) => [r.month, r]));
  return {
    fees: feeRows.map((r) => ({ key: r.id, label: r.villa, note: r.owner, amountMinor: BigInt(r.fee) })),
    cleanings: rowsOf<{ id: string; name: string; description: string; amount: string }>(cleanings).map((r) => ({ key: r.id, label: r.name, note: r.description, amountMinor: BigInt(r.amount) })),
    salaries: spentRows.filter((r) => r.salary).map((r) => ({ key: `${r.label}|${r.role}`, label: r.label, note: r.role, amountMinor: r.amountMinor })),
    costs: spentRows.filter((r) => !r.salary).map((r) => ({ key: r.label, label: r.label, note: r.n === 1 ? "1 cost" : `${r.n} costs`, amountMinor: r.amountMinor })),
    drafts: feeRows.filter((r) => r.draft).length,
    statements: feeRows.length,
    otherCurrencies: rowsOf<{ n: number }>(other)[0]?.n ?? 0,
    months: Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)).map((m) => ({ month: m, earnedMinor: BigInt(byMonth.get(m)?.earned ?? 0), spentMinor: BigInt(byMonth.get(m)?.spent ?? 0) })),
  };
}

import { humanize } from "@/lib/display";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq, and } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { payrollRuns } from "@/lib/db/schema/payroll";
import { requireOrgId } from "@/features/auth/require-org";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { listRunExpenseLines, listRunPayslips } from "@/features/payroll/services";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Paid month" };
export const dynamic = "force-dynamic";

function fmtMoney(minor: bigint, currency: string): string {
  const major = Number(minor) / 100;
  return `${currency} ${major.toLocaleString("en-GB", {
    minimumFractionDigits: major % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

const short = (minor: bigint | number, currency: string): string =>
  `${currency} ${new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(Number(minor) / 100).toUpperCase()}`;

const PAID_BY: Record<string, string> = { owner: "Owners pay", management: "The company pays", shared_pool: "Shared between villas" };

/** Org-scoped run header — null when the run is missing or cross-org. */
async function getRun(id: string) {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const [run] = await db
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.id, id), eq(payrollRuns.organizationId, organizationId)))
    .limit(1);
  return run ?? null;
}

export default async function PayrollRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const run = await getRun(id);
  if (!run) notFound();

  const [lines, payslips] = await Promise.all([listRunExpenseLines(id), listRunPayslips(id)]);
  const currency = run.currency;

  // Run-level statutory totals (sum across payslips).
  const totals = payslips.reduce(
    (acc, p) => ({
      gross: acc.gross + p.grossMinor,
      employer: acc.employer + p.employerContribMinor,
      employee: acc.employee + p.employeeBpjsMinor,
      pph21: acc.pph21 + p.pph21Minor,
      net: acc.net + p.netTakeHomeMinor,
      total: acc.total + p.totalEmployerCostMinor,
    }),
    { gross: 0n, employer: 0n, employee: 0n, pph21: 0n, net: 0n, total: 0n },
  );

  const toState = totals.employer + totals.employee + totals.pph21;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/payroll", label: "Payroll" }} title={run.label} lead="What this month cost and what each person took home." />
      <FigureStrip
        lead={{ label: "Cost of the month", value: short(run.totalMinor, currency), sub: `${run.expenseCount} ${run.expenseCount === 1 ? "line" : "lines"} in Expenses` }}
        rest={[
          { label: "People paid", value: run.staffCount, sub: payslips.length > 0 ? `${payslips.length} with payslips` : "no payslips" },
          ...(payslips.length > 0
            ? [
                { label: "Taken home", value: short(totals.net, currency), sub: "after insurance and tax" },
                { label: "To the state", value: short(toState, currency), sub: "BPJS and PPh21" },
              ]
            : []),
        ]}
      />

      <WorkCard title="Payslips" count={payslips.length > 0 ? payslips.length : undefined}>
        {payslips.length === 0 ? (
          <p className="case-text">
            No payslips for this month. Switch on insurance and tax for a person on a monthly salary and in <Link href="/dashboard/payroll/settings">Taxes and insurance</Link>, then the next month will have them.
          </p>
        ) : (
          <ul className="slips">
            {payslips.map((p) => (
              <li key={p.id}>
                <details>
                  <summary>
                    <span>
                      <b>{p.staffName}</b>
                      <small>
                        {[p.roleLabel, p.prorationNumerator < p.prorationDenominator && `${p.prorationNumerator} of ${p.prorationDenominator} days`].filter(Boolean).join(", ")}
                      </small>
                    </span>
                    <span className="net">
                      <b>{fmtMoney(p.netTakeHomeMinor, p.currency)}</b>
                      <small>takes home</small>
                    </span>
                  </summary>
                  <div className="work-pair">
                    <dl>
                      <Line label="Salary" value={fmtMoney(p.grossMinor, p.currency)} />
                      <Line label="Pension and old age (JHT, JP)" value={`−${fmtMoney(p.employeeJhtMinor + p.employeeJpMinor, p.currency)}`} />
                      <Line label="Health insurance" value={`−${fmtMoney(p.employeeKesehatanMinor, p.currency)}`} />
                      <Line label={`Income tax, PPh21${p.terCategory ? ` (TER ${humanize(p.terCategory)})` : ""}`} value={`−${fmtMoney(p.pph21Minor, p.currency)}`} />
                      <Line total label="Takes home" value={fmtMoney(p.netTakeHomeMinor, p.currency)} />
                    </dl>
                    <dl>
                      <Line label="Salary" value={fmtMoney(p.grossMinor, p.currency)} />
                      <Line label="Pension and old age (JHT, JP)" value={fmtMoney(p.employerJhtMinor + p.employerJpMinor, p.currency)} />
                      <Line label="Accident and life (JKK, JKM)" value={fmtMoney(p.employerJkkMinor + p.employerJkmMinor, p.currency)} />
                      <Line label="Health insurance" value={fmtMoney(p.employerKesehatanMinor, p.currency)} />
                      <Line total label="Costs the employer" value={fmtMoney(p.totalEmployerCostMinor, p.currency)} />
                    </dl>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>

      <WorkCard title="Lines in Expenses" count={lines.length} aside={<Link href="/dashboard/finance/expenses" className="btn btn-ghost btn-sm">All expenses</Link>}>
        {lines.length === 0 ? (
          <p className="case-none">No lines were posted.</p>
        ) : (
          <ul className="rules">
            {lines.map((l) => (
              <li key={l.id}>
                <div>
                  <b>{l.description}</b>
                  <small>
                    {PAID_BY[l.costBearer] ?? humanize(l.costBearer)}, {humanize(l.allocationScope).toLowerCase()}
                  </small>
                </div>
                <span>{fmtMoney(l.amountMinor, l.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

function Line({ label, value, total }: { label: string; value: string; total?: boolean }) {
  return (
    <div data-total={total || undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

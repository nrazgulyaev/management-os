import { humanize } from "@/lib/display";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq, and } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { payrollRuns } from "@/lib/db/schema/payroll";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { listRunExpenseLines, listRunPayslips } from "@/features/payroll/services";
import { money, shortMoney } from "../../money";
import { ReopenRun } from "../../pay-forms";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Paid month" };
export const dynamic = "force-dynamic";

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

  const edits = hasPermission(await getCurrentUserContext(), "finance.write");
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

  const thr = run.kind === "thr";
  const open = run.status === "voided";
  const toState = totals.employer + totals.employee + totals.pph21;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/payroll", label: "Payroll" }}
        title={run.label}
        lead={thr ? "What the allowance cost and what each person took home." : "What this month cost and what each person took home."}
        actions={open || !edits ? undefined : <ReopenRun id={run.id} />}
      />
      {open && (
        <section className="fin-notice">
          <p>This posting was opened for changes, its lines no longer count{edits ? ". Post it again to replace it." : " until the accountant posts it again."}</p>
          {edits && <Link href={thr ? "/dashboard/payroll/thr" : `/dashboard/payroll/month/${run.periodMonth.slice(0, 7)}`} className="btn btn-primary">
            Check and post
          </Link>}
        </section>
      )}
      <FigureStrip
        lead={{ label: thr ? "Cost of the THR" : "Cost of the month", value: shortMoney(run.totalMinor, currency), sub: `${run.expenseCount} ${run.expenseCount === 1 ? "line" : "lines"} in Expenses` }}
        rest={[
          { label: "People paid", value: run.staffCount, sub: payslips.length > 0 ? `${payslips.length} with payslips` : "no payslips" },
          ...(payslips.length > 0
            ? [
                { label: "Taken home", value: shortMoney(totals.net, currency), sub: "after insurance and tax" },
                { label: "To the state", value: shortMoney(toState, currency), sub: "BPJS and PPh21" },
              ]
            : []),
        ]}
      />

      <WorkCard title="Payslips" count={payslips.length > 0 ? payslips.length : undefined}>
        {payslips.length === 0 ? (
          <p className="case-text">
            No payslips for this month: it was posted before everyone got one.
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
                        {[p.roleLabel, p.prorationNumerator < p.prorationDenominator && `${p.prorationNumerator} of ${p.prorationDenominator} ${thr ? "months" : "days"}`, p.editedFields.length > 0 && "changed by hand", p.note].filter(Boolean).join(", ")}
                      </small>
                    </span>
                    <span className="net">
                      <b>{money(p.netTakeHomeMinor, p.currency)}</b>
                      <small>takes home</small>
                    </span>
                  </summary>
                  <div className="work-pair">
                    <dl>
                      <Line label={thr ? "THR" : "Salary"} value={money(p.grossMinor, p.currency)} />
                      <Line label="Pension and old age (JHT, JP)" minor={p.employeeJhtMinor + p.employeeJpMinor} value={`−${money(p.employeeJhtMinor + p.employeeJpMinor, p.currency)}`} />
                      <Line label="Health insurance" minor={p.employeeKesehatanMinor} value={`−${money(p.employeeKesehatanMinor, p.currency)}`} />
                      <Line label={`Income tax, PPh21${p.terCategory ? ` (TER ${humanize(p.terCategory)})` : ""}`} minor={p.pph21Minor} value={`−${money(p.pph21Minor, p.currency)}`} />
                      <Line total label="Takes home" value={money(p.netTakeHomeMinor, p.currency)} />
                    </dl>
                    <dl>
                      <Line label={thr ? "THR" : "Salary"} value={money(p.grossMinor, p.currency)} />
                      <Line label="Pension and old age (JHT, JP)" minor={p.employerJhtMinor + p.employerJpMinor} value={money(p.employerJhtMinor + p.employerJpMinor, p.currency)} />
                      <Line label="Accident and life (JKK, JKM)" minor={p.employerJkkMinor + p.employerJkmMinor} value={money(p.employerJkkMinor + p.employerJkmMinor, p.currency)} />
                      <Line label="Health insurance" minor={p.employerKesehatanMinor} value={money(p.employerKesehatanMinor, p.currency)} />
                      <Line total label="Costs the employer" value={money(p.totalEmployerCostMinor, p.currency)} />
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
                    {l.charged ? "In the Service Charge" : (PAID_BY[l.costBearer] ?? humanize(l.costBearer))}, {humanize(l.allocationScope).toLowerCase()}
                  </small>
                </div>
                <span>{money(l.amountMinor, l.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

/** A deduction of nothing is not listed. */
function Line({ label, value, total, minor }: { label: string; value: string; total?: boolean; minor?: bigint }) {
  if (minor === 0n) return null;
  return (
    <div data-total={total || undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FigureStrip, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { addMonths, monthName, readMonth } from "@/features/finance/month-pure";
import { withStatutory } from "@/features/payroll/month-pure";
import { salarySheet, sheetTotal } from "@/features/payroll/sheet";
import { shortMoney } from "../../money";
import { PaySheet } from "../../pay-sheet";

export const metadata = { title: "Pay for the month" };
export const dynamic = "force-dynamic";

export default async function PayMonthPage({ params }: { params: Promise<{ month: string }> }) {
  const month = readMonth((await params).month, "");
  if (!month) notFound();
  const sheet = await salarySheet(await requireOrgId(), month);
  if (sheet.run) redirect(`/dashboard/payroll/runs/${sheet.run.id}`);
  const { slips, settings } = sheet;
  const edits = hasPermission(await getCurrentUserContext(), "finance.write");
  const currency = slips[0]?.member.currency ?? "IDR";
  const same = slips.filter((s) => s.member.currency === currency);
  const add = (of: (s: (typeof same)[number]) => bigint) => same.reduce((a, s) => a + of(s), 0n);
  const bare = slips.filter((s) => !withStatutory(s.member, settings)).length;
  const changed = slips.filter((s) => s.edited.length > 0).length;
  const deducted = add((s) => s.employerMinor + s.employeeMinor + s.amounts.pph21);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/payroll", label: "Payroll" }}
        title={`Pay for ${monthName(month)}`}
        lead={edits ? "Check everyone's pay, correct what is needed, then post it." : "Everyone's pay for the month, not posted yet."}
        actions={
          <nav className="work-step" aria-label="Month">
            <Link href={`/dashboard/payroll/month/${addMonths(month, -1)}`} aria-label="Previous month">
              ‹
            </Link>
            <Link href={`/dashboard/payroll/month/${month}`}>{monthName(month)}</Link>
            <Link href={`/dashboard/payroll/month/${addMonths(month, 1)}`} aria-label="Next month">
              ›
            </Link>
          </nav>
        }
      />
      {slips.length === 0 ? (
        <WorkEmpty title="Nobody to pay this month" actions={<Link href="/dashboard/payroll" className="btn btn-primary">Back to payroll</Link>}>
          {sheet.left.length > 0 ? `${sheet.left.map((l) => `${l.name}: ${l.why}`).join(", ")}.` : "Add people with their monthly pay first."}
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Cost of the month", value: shortMoney(sheetTotal(slips, currency), currency), sub: changed > 0 ? `${changed} changed by hand` : "as calculated" }}
            rest={[
              { label: "Taken home", value: shortMoney(add((s) => s.netMinor), currency), sub: `${slips.length} ${slips.length === 1 ? "person" : "people"}` },
              { label: "BPJS", value: shortMoney(add((s) => s.employerMinor + s.employeeMinor), currency), sub: "from both sides" },
              { label: "Income tax", value: shortMoney(add((s) => s.amounts.pph21), currency), sub: "PPh21" },
            ]}
          />
          {edits && bare > 0 && (
            <section className="fin-notice">
              <p>
                {bare === slips.length ? "BPJS and tax are not set up yet." : `${bare} of ${slips.length} people have no BPJS or tax.`} Pay for them is posted without contributions.
              </p>
              <Link href="/dashboard/payroll/benefits" className="btn btn-primary">
                Set up BPJS
              </Link>
            </section>
          )}
          {edits && month.endsWith("-12") && deducted > 0n && (
            <section className="fin-notice">
              <p>
                In December PPh21 is recounted for the whole year. This page counts it as an ordinary month: take the final figure from your accountant and type it in.
              </p>
            </section>
          )}
          <PaySheet sheet={sheet} title="People" post={`Post ${monthName(month)}`} />
        </>
      )}
    </div>
  );
}

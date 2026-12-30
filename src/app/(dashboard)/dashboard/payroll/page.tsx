import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { getPayrollSummary, listPayrollRuns, listStaff } from "@/features/payroll/services";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { RunPayroll } from "./run-payroll";
import { StaffRowActions } from "./staff-row-actions";

export const metadata = { title: "Payroll" };
export const dynamic = "force-dynamic";

function money(minor: bigint, currency: string): string {
  return `${currency} ${(Number(minor) / 100).toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;
}

const shortMoney = (minor: bigint, currency: string) =>
  `${currency} ${new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(Number(minor) / 100).toUpperCase()}`;

const PAID_BY: Record<string, string> = { owner: "Owners pay", management: "The company pays", shared_pool: "Shared between villas" };

function howPaid(s: { compMode: string; assignmentCount: number }): string {
  if (s.compMode === "per_service") return "No monthly pay";
  if (s.compMode === "per_villa_fixed") return `Per villa, ${s.assignmentCount} ${s.assignmentCount === 1 ? "villa" : "villas"}`;
  return "Monthly salary";
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join("")
    .toUpperCase();

export default async function PayrollPage() {
  const [staff, runs, summary] = await Promise.all([listStaff(), listPayrollRuns(), getPayrollSummary()]);
  const month = baliDate().slice(0, 7);
  const currency = summary.currency ?? "IDR";
  const active = staff.filter((s) => s.active);
  // Sums in different currencies are never added up: the strip shows the main one.
  const cost = (bearer?: string) =>
    active.filter((s) => s.currency === currency && (!bearer || s.costBearer === bearer)).reduce((sum, s) => sum + s.monthlyCostMinor, 0n);
  const total = cost();
  const owners = cost("owner");
  const others = [...new Set(active.filter((s) => s.currency !== currency && s.monthlyCostMinor > 0n).map((s) => s.currency))];
  const paid = runs.some((r) => String(r.periodMonth).slice(0, 7) === month);
  const people = [...staff].sort((a, b) => Number(b.active) - Number(a.active));

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Payroll"
        lead="Who is paid, how much, and who bears the cost."
        actions={
          staff.length > 0 && (
            <>
              <Link href="/dashboard/payroll/settings" className="btn btn-ghost">
                Taxes and insurance
              </Link>
              <Link href="/dashboard/payroll/new" className="btn btn-ghost">
                Add a person
              </Link>
            </>
          )
        }
      />
      {staff.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nobody on the payroll yet" actions={<Link href="/dashboard/payroll/new" className="btn btn-primary">Add a person</Link>}>
          Add housekeepers, pool and garden staff with their monthly pay. Once a month one button turns it into expenses and owner statements.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Every month",
              value: shortMoney(total, currency),
              share: total > 0n ? Number((owners * 1000n) / total) / 1000 : 0,
              sub: `${shortMoney(owners, currency)} of it owners pay${others.length > 0 ? `, plus pay in ${others.join(", ")}` : ""}`,
            }}
            rest={[
              { label: "People", value: active.length, sub: staff.length > active.length ? `${staff.length - active.length} no longer work` : "all working" },
              { label: "The company pays", value: shortMoney(cost("management"), currency), sub: "not in owner statements" },
              { label: "Shared", value: shortMoney(cost("shared_pool"), currency), sub: "split between villas" },
            ]}
          />
          <div className="stock-cols">
            <WorkCard title="People" count={people.length}>
              <ul className="stays people">
                {people.map((s) => (
                  <li key={s.id} data-past={!s.active || undefined}>
                    <span className="face" aria-hidden>
                      {initials(s.fullName)}
                    </span>
                    <div className="who">
                      <b>{s.fullName}</b>
                      <small>{s.roleLabel}</small>
                    </div>
                    <div className="when">
                      <b>{PAID_BY[s.costBearer] ?? s.costBearer}</b>
                      <small>
                        {[howPaid(s), s.statutoryEnabled && "with BPJS and tax", s.endedOn && `until ${stayDay(String(s.endedOn))}`].filter(Boolean).join(", ")}
                      </small>
                    </div>
                    <div className="sum">{s.compMode === "per_service" ? "Per job" : money(s.monthlyCostMinor, s.currency)}</div>
                    <StaffRowActions id={s.id} active={s.active} />
                  </li>
                ))}
              </ul>
            </WorkCard>

            <WorkCard title="Paid months" count={runs.length}>
              <div className="pay-now">
                {paid && <StateDot tone="ok">This month is already posted</StateDot>}
                <RunPayroll defaultMonth={month} />
                <p className="case-none">Each month can be posted once. The amounts go to Expenses and to owner statements.</p>
              </div>
              {runs.length > 0 && (
                <ul className="orders">
                  {runs.map((r) => (
                    <li key={r.id}>
                      <Link href={`/dashboard/payroll/runs/${r.id}`}>{r.label}</Link>
                      <span>{shortMoney(r.totalMinor, r.currency)}</span>
                      <small>
                        {r.staffCount} {r.staffCount === 1 ? "person" : "people"}, posted {stayDay(baliDate(new Date(r.postedAt)))}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
            </WorkCard>
          </div>
        </>
      )}
    </div>
  );
}

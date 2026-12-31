import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { getOrgPayrollSettings, getPayrollSummary, listPayrollRuns, listStaff } from "@/features/payroll/services";
import { THR_HOLIDAY_NAMES } from "@/features/payroll/thr-pure";
import { costByPayer, paidBy } from "@/features/payroll/payer-pure";
import { chargesByPerson } from "@/features/service-charge/people";
import { requireDb } from "@/lib/db/client";
import { sheetTotal, thrSheet, type ThrSheet } from "@/features/payroll/sheet";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { THR_HOLIDAYS, type ThrHoliday } from "@/lib/db/schema/payroll";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { money, shortMoney } from "./money";
import { OpenMonth } from "./pay-forms";
import { StaffRowActions } from "./staff-row-actions";

export const metadata = { title: "Payroll" };
export const dynamic = "force-dynamic";

function howPaid(s: { compMode: string; assignmentCount: number }): string {
  if (s.compMode === "per_service") return "No monthly pay";
  if (s.compMode === "per_villa_fixed") return `Per villa, ${s.assignmentCount} ${s.assignmentCount === 1 ? "villa" : "villas"}`;
  return "Monthly salary";
}

function bpjsOf(s: { compMode: string; statutoryEnabled: boolean; bpjsHealth: boolean; bpjsWork: boolean; bpjsPension: boolean }, on: boolean): string | false {
  if (s.compMode === "per_service") return false;
  const has = [s.bpjsHealth, s.bpjsWork, s.bpjsPension].filter(Boolean).length;
  return !on || !s.statutoryEnabled || has === 0 ? "no BPJS" : has === 3 ? "BPJS" : "part of BPJS";
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join("")
    .toUpperCase();

export default async function PayrollPage() {
  const [staff, runs, summary, settings] = await Promise.all([listStaff(), listPayrollRuns(), getPayrollSummary(), getOrgPayrollSettings()]);
  const organizationId = await requireOrgId();
  const charges = await chargesByPerson(requireDb(), organizationId);
  const edits = hasPermission(await getCurrentUserContext(), "finance.write");
  const statutory = settings?.statutoryEnabled ?? false;
  const today = baliDate();
  const month = today.slice(0, 7);
  const holidays = THR_HOLIDAYS.filter((h) => staff.some((s) => s.active && s.thrHoliday === h));
  const thr = (await Promise.all(holidays.map((h) => thrSheet(organizationId, h, today))))
    .filter((t): t is ThrSheet => t.date !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
  const currency = summary.currency ?? "IDR";
  const active = staff.filter((s) => s.active);
  // Sums in different currencies are never added up: the strip shows the main one.
  const mine = active.filter((s) => s.currency === currency);
  const total = mine.reduce((sum, s) => sum + s.monthlyCostMinor, 0n);
  const by = costByPayer(mine, charges);
  const others = [...new Set(active.filter((s) => s.currency !== currency && s.monthlyCostMinor > 0n).map((s) => s.currency))];
  const paid = runs.some((r) => r.kind === "salary" && String(r.periodMonth).slice(0, 7) === month);
  const people = [...staff].sort((a, b) => Number(b.active) - Number(a.active));

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Payroll"
        lead="Who is paid, how much, and who pays for them."
        actions={
          staff.length > 0 && edits && (
            <>
              <Link href="/dashboard/payroll/thr" className="btn btn-ghost">
                THR
              </Link>
              <Link href="/dashboard/payroll/benefits" className="btn btn-ghost">
                BPJS and THR for people
              </Link>
              <Link href="/dashboard/payroll/new" className="btn btn-ghost">
                Add a person
              </Link>
            </>
          )
        }
      />
      {staff.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nobody on the payroll yet" actions={edits && <Link href="/dashboard/payroll/new" className="btn btn-primary">Add a person</Link>}>
          Add housekeepers, pool and garden staff with their monthly pay. Once a month one button turns it into expenses and owner statements.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Every month, before BPJS",
              value: shortMoney(total, currency),
              share: total > 0n ? Number(((by.serviceCharge + by.owners) * 1000n) / total) / 1000 : 0,
              sub: `${shortMoney(by.serviceCharge + by.owners, currency)} of it owners pay${others.length > 0 ? `, plus pay in ${others.join(", ")}` : ""}`,
            }}
            rest={[
              { label: "People", value: active.length, sub: staff.length > active.length ? `${staff.length - active.length} no longer work` : "all working" },
              { label: "Service Charge pays", value: shortMoney(by.serviceCharge, currency), sub: by.owners > 0n ? `${shortMoney(by.owners, currency)} more in owner statements` : "in the bills of the complexes" },
              { label: "Our company pays", value: shortMoney(by.company, currency), sub: "owners do not see it" },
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
                      <b>{paidBy(s.costBearer, charges.get(s.id) ?? [])}</b>
                      <small>
                        {[howPaid(s), bpjsOf(s, statutory), s.thrHoliday && `THR for ${THR_HOLIDAY_NAMES[s.thrHoliday as ThrHoliday]}`, s.endedOn && `until ${stayDay(String(s.endedOn))}`].filter(Boolean).join(", ")}
                      </small>
                    </div>
                    <div className="sum">{s.compMode === "per_service" ? "Per job" : money(s.monthlyCostMinor, s.currency)}</div>
                    {edits && <StaffRowActions id={s.id} active={s.active} />}
                  </li>
                ))}
              </ul>
            </WorkCard>

            <div className="pay-side">
            <WorkCard title="Paid months" count={runs.length}>
              <div className="pay-now">
                {paid && <StateDot tone="ok">This month is already posted</StateDot>}
                <OpenMonth month={month} label={edits ? "Check and post" : "See the month"} />
                <p className="case-none">
                  {edits
                    ? "You see everyone's pay with BPJS and tax and can correct any amount before it goes to Expenses and owner statements."
                    : "Everyone's pay with BPJS and tax. The accountant changes and posts it."}
                </p>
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
            <WorkCard title="THR" aside={<Link href="/dashboard/payroll/thr" className="btn btn-ghost btn-sm">Open THR</Link>}>
              {thr.length === 0 ? (
                <p className="case-text">
                  The holiday allowance is counted once {edits ? <>you <Link href="/dashboard/payroll/benefits">choose a holiday for each person</Link></> : "a holiday is chosen for each person"}.
                </p>
              ) : (
                <ul className="orders">
                  {thr.map((t) => (
                    <li key={t.holiday} data-late={!t.run && t.payBy < today ? "" : undefined}>
                      <Link href="/dashboard/payroll/thr">{t.label.replace(/^THR, /, "")}</Link>
                      <span>{shortMoney(t.run?.totalMinor ?? sheetTotal(t.slips, "IDR"), "IDR")}</span>
                      <small>{t.run ? "posted" : `${t.slips.length} ${t.slips.length === 1 ? "person" : "people"}, pay by ${stayDay(t.payBy)}`}</small>
                    </li>
                  ))}
                </ul>
              )}
            </WorkCard>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

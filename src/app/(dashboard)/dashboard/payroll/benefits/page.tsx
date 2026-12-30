import Link from "next/link";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { getOrgPayrollSettings, listStaff, toStatutorySettings } from "@/features/payroll/services";
import { terCategoryFor } from "@/features/payroll/statutory";
import { THR_HOLIDAY_NAMES } from "@/features/payroll/thr-pure";
import { PTKP_STATUSES, THR_HOLIDAYS } from "@/lib/db/schema/payroll";
import { money } from "../money";
import { BenefitsForm } from "../pay-forms";

export const metadata = { title: "BPJS and THR" };
export const dynamic = "force-dynamic";

const PTKP_WORDS = (s: string) => {
  const [who, n] = s.split("/");
  return `${s}: ${who === "K" ? "married" : "single"}, ${n === "0" ? "no dependants" : n === "1" ? "1 dependant" : `${n} dependants`}`;
};

export default async function BenefitsPage() {
  const [staff, row] = await Promise.all([listStaff(), getOrgPayrollSettings()]);
  const s = toStatutorySettings(row);
  const people = staff.filter((p) => p.active && p.compMode !== "per_service");
  const work = s.jhtEmployerPct + s.jkkEmployerPct + s.jkmEmployerPct;
  const on = (p: (typeof people)[number], flag: boolean) => s.statutoryEnabled && p.statutoryEnabled && flag;
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/payroll", label: "Payroll" }}
        title="BPJS and THR"
        lead="Choose who is in which programme and whose holiday the THR is paid for. Every month and every THR is then counted by itself."
        actions={
          <Link href="/dashboard/payroll/settings" className="btn btn-ghost">
            Rates and limits
          </Link>
        }
      />
      {people.length === 0 ? (
        <WorkEmpty title="Nobody on the payroll yet" actions={<Link href="/dashboard/payroll/new" className="btn btn-primary">Add a person</Link>}>
          Add people with their monthly pay first, then choose their BPJS and THR here.
        </WorkEmpty>
      ) : (
        <>
          <WorkCard title="What it adds">
            <dl className="set-checks">
              <div>
                <dt>Health</dt>
                <dd>
                  {s.kesehatanEmployerPct}% from the employer, {s.kesehatanEmployeePct}% from pay
                </dd>
              </div>
              <div>
                <dt>Work and old age (JHT, JKK, JKM)</dt>
                <dd>
                  {Number(work.toFixed(2))}% from the employer, {s.jhtEmployeePct}% from pay
                </dd>
              </div>
              <div>
                <dt>Pension (JP)</dt>
                <dd>
                  {s.jpEmployerPct}% from the employer, {s.jpEmployeePct}% from pay
                </dd>
              </div>
              <div>
                <dt>Lowest wage for health</dt>
                <dd>{s.kesehatanFloorMinor > 0n ? money(s.kesehatanFloorMinor, "IDR") : <Link href="/dashboard/payroll/settings">Not set: add your regency&apos;s UMK</Link>}</dd>
              </div>
            </dl>
          </WorkCard>
          <WorkCard title="People" count={people.length}>
            <BenefitsForm
              people={people.map((p) => ({
                id: p.id,
                name: p.fullName,
                role: p.roleLabel,
                health: on(p, p.bpjsHealth),
                work: on(p, p.bpjsWork),
                pension: on(p, p.bpjsPension),
                ptkp: p.statutoryEnabled ? (p.ptkpStatus ?? "") : "",
                holiday: p.thrHoliday ?? "",
                hired: p.hiredOn ?? "",
              }))}
              ptkp={PTKP_STATUSES.map((v) => ({ value: v, label: `${PTKP_WORDS(v)} (TER ${terCategoryFor(v)})` }))}
              holidays={THR_HOLIDAYS.map((v) => ({ value: v, label: THR_HOLIDAY_NAMES[v] }))}
            />
          </WorkCard>
        </>
      )}
    </div>
  );
}

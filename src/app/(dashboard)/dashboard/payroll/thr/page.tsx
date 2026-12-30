import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listStaff } from "@/features/payroll/services";
import { sheetTotal, thrSheet, type ThrSheet } from "@/features/payroll/sheet";
import { THR_HOLIDAY_NAMES, isHoliday } from "@/features/payroll/thr-pure";
import { THR_HOLIDAYS } from "@/lib/db/schema/payroll";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";
import { shortMoney } from "../money";
import { HolidayDate } from "../pay-forms";
import { PaySheet } from "../pay-sheet";

export const metadata = { title: "THR" };
export const dynamic = "force-dynamic";

const inDays = (n: number) => (n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

export default async function ThrPage() {
  const organizationId = await requireOrgId();
  const today = baliDate();
  const edits = hasPermission(await getCurrentUserContext(), "finance.write");
  const staff = (await listStaff()).filter((s) => s.active);
  const used = THR_HOLIDAYS.filter((h) => staff.some((s) => s.thrHoliday === h));
  const all = await Promise.all(used.map((h) => thrSheet(organizationId, h, today)));
  const known = all.filter((s): s is ThrSheet => s.date !== null).sort((a, b) => a.date.localeCompare(b.date));
  const unknown = all.filter((s) => s.date === null) as { holiday: ThrSheet["holiday"]; year: number }[];
  const unset = staff.filter((s) => s.compMode !== "per_service" && !isHoliday(s.thrHoliday));
  const next = known.find((s) => !s.run && s.slips.length > 0);
  const toGo = next ? nightsBetween(today, next.payBy) : 0;
  const open = known.filter((s) => !s.run);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/payroll", label: "Payroll" }}
        title="THR"
        lead="The yearly holiday allowance: a month's pay after a year of work, a share of it before that. The law wants it paid at least 7 days before the holiday."
        actions={
          edits && <Link href="/dashboard/payroll/benefits" className="btn btn-ghost">
            Who gets which holiday
          </Link>
        }
      />
      {used.length === 0 ? (
        <WorkEmpty
          title="Choose a holiday for each person"
          actions={
            edits && <Link href={staff.length > 0 ? "/dashboard/payroll/benefits" : "/dashboard/payroll/new"} className="btn btn-primary">
              {staff.length > 0 ? "Choose holidays" : "Add a person"}
            </Link>
          }
        >
          THR is paid for the holiday of each person: Nyepi, Idul Fitri, Christmas, Waisak or Imlek. Choose it once and the amounts and dates are counted every year.
        </WorkEmpty>
      ) : (
        <>
          {next && (
            <FigureStrip
              lead={{
                label: `Next: ${THR_HOLIDAY_NAMES[next.holiday]}`,
                value: stayDay(next.payBy),
                sub: toGo < 0 ? "the last day to pay has passed" : `the last day to pay, ${inDays(toGo)}`,
              }}
              rest={open.map((s) => {
                const currency = s.slips[0]?.member.currency ?? "IDR";
                return { label: s.label.replace(/^THR, /, ""), value: shortMoney(sheetTotal(s.slips, currency), currency), sub: `${s.slips.length} ${s.slips.length === 1 ? "person" : "people"}, pay by ${stayDay(s.payBy)}`, tone: s.payBy < today ? ("danger" as const) : undefined };
              })}
            />
          )}
          {unset.length > 0 && (
            <section className="fin-notice">
              <p>
                No holiday chosen for {unset.slice(0, 4).map((s) => s.fullName).join(", ")}
                {unset.length > 4 && ` and ${unset.length - 4} more`}. Their THR is not counted.
              </p>
              {edits && <Link href="/dashboard/payroll/benefits" className="btn btn-primary">
                Choose holidays
              </Link>}
            </section>
          )}
          {known.map((s) =>
            s.run ? (
              <WorkCard key={s.holiday} title={s.label.replace(/^THR, /, "")} aside={<StateDot tone="ok">Posted</StateDot>}>
                <p className="case-text">
                  <Link href={`/dashboard/payroll/runs/${s.run.id}`}>{shortMoney(s.run.totalMinor, s.run.currency)}</Link> for {s.run.staffCount} {s.run.staffCount === 1 ? "person" : "people"}.
                </p>
              </WorkCard>
            ) : (
              <PaySheet
                key={s.holiday}
                sheet={s}
                title={`${s.label.replace(/^THR, /, "")}, pay by ${stayDay(s.payBy)}`}
                post="Post THR"
                aside={edits && <HolidayDate holiday={s.holiday} name={THR_HOLIDAY_NAMES[s.holiday]} year={Number(s.date.slice(0, 4))} date={s.date} />}
              />
            ),
          )}
          {unknown.map((u) => (
            <WorkCard key={u.holiday} title={`${THR_HOLIDAY_NAMES[u.holiday]} ${u.year}`} note={edits ? "Enter the date once the government announces it, and the amounts will appear here." : "The date is not announced yet."}>
              {edits && <HolidayDate holiday={u.holiday} name={THR_HOLIDAY_NAMES[u.holiday]} year={u.year} date={null} />}
            </WorkCard>
          ))}
        </>
      )}
    </div>
  );
}

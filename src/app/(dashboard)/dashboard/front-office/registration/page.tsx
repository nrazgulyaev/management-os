import Link from "next/link";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate } from "@/features/availability/villa-availability";
import { registrationExport, stayTaxSettings } from "@/features/stay-tax/stay-tax";
import { missingFields, monthRange, periodOf } from "@/features/stay-tax/stay-tax-pure";
import { getWorkTools } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Guest registration" };
export const dynamic = "force-dynamic";

export default async function GuestRegistrationPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "bookings.write")) return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  const organizationId = await requireOrgId();
  const on = (await getWorkTools(organizationId)).stayTax;
  const sp = await searchParams;
  const month = monthRange(baliDate().slice(0, 7))!;
  const lastDay = new Date(Date.parse(`${month.to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const period = periodOf(sp.from ?? "", sp.to ?? "") ?? { from: month.from, to: lastDay };

  const header = <WorkHead crumb={{ href: "/dashboard/front-office", label: "Front desk" }} title="Guest registration" lead="Details of the guests who arrive, for your records and reports. Nothing is sent to any authority from here." />;
  if (!on) {
    return (
      <div className="work">
        {header}
        <WorkEmpty photo="villa-hillside" title="Prepared, and switched off">
          Which guest details you must keep and report is a question for your adviser. After the answer, a director or finance manager switches this on under Finance, Taxes, Stay taxes.
        </WorkEmpty>
      </div>
    );
  }

  const [rows, settings] = await Promise.all([
    safeQuery("registration.period", registrationExport(organizationId, period.from, period.to, { numbers: false }), null, 8000),
    stayTaxSettings(organizationId),
  ]);
  // The page shows counts only; names and numbers stay in the booking and the file.
  const stays = new Map<string, { bookingId: string; code: string; villa: string | null; checkIn: string; guests: number; incomplete: number }>();
  for (const r of rows ?? []) {
    const s = stays.get(r.code) ?? { bookingId: r.booking_id, code: r.code, villa: r.villa, checkIn: r.check_in, guests: 0, incomplete: 0 };
    if (r.full_name !== null) {
      s.guests += 1;
      const have = { fullName: r.full_name, nationality: r.nationality, idType: r.id_type, idNumber: r.idNumber, dateOfBirth: r.dob, arrivalDate: r.arrival, departureDate: r.departure };
      if (!r.purged && missingFields(have, settings.requiredFields).length) s.incomplete += 1;
    }
    stays.set(r.code, s);
  }

  const list = [...stays.values()];
  const done = list.filter((s) => s.guests > 0 && !s.incomplete).length;

  return (
    <div className="work">
      {header}
      {rows !== null && list.length > 0 && (
        <FigureStrip
          lead={{ label: "Stays recorded in full", value: `${done} of ${list.length}`, share: done / list.length, sub: done === list.length ? "nothing is missing" : "the rest need details" }}
          rest={[
            { label: "Nothing recorded", value: list.filter((s) => s.guests === 0).length, sub: "stays", tone: list.some((s) => s.guests === 0) ? "warn" : undefined },
            { label: "Guests recorded", value: list.reduce((n, s) => n + s.guests, 0), sub: `arrive ${stayDay(period.from)} to ${stayDay(period.to)}` },
          ]}
        />
      )}
      <WorkCard
        title="Stays"
        count={list.length || undefined}
        aside={
          <form method="get" className="pick-days">
            <label>
              From <input type="date" name="from" defaultValue={period.from} />
            </label>
            <label>
              to <input type="date" name="to" defaultValue={period.to} />
            </label>
            <button type="submit" className="btn">
              Show
            </button>
          </form>
        }
      >
        {rows === null ? (
          <p role="alert" className="case-none">
            The list did not load. Reload the page.
          </p>
        ) : list.length === 0 ? (
          <p className="case-none">Nobody arrives in these days.</p>
        ) : (
          <ul className="stays runs">
            {list.map((s) => (
              <li key={s.code}>
                <div className="who">
                  <Link href={`/dashboard/bookings/${s.bookingId}/registration`}>{s.villa ?? "Villa"}</Link>
                  <small>Booking {s.code}</small>
                </div>
                <div className="said">{s.guests === 0 ? "No guest written down" : `${s.guests} ${s.guests === 1 ? "guest" : "guests"} written down`}</div>
                <StateDot tone={s.guests === 0 ? "danger" : s.incomplete ? "warn" : "ok"}>{s.guests === 0 ? "Empty" : s.incomplete ? `${s.incomplete} not complete` : "Complete"}</StateDot>
                <span className="at">Arrives {stayDay(s.checkIn)}</span>
              </li>
            ))}
          </ul>
        )}
        {hasPermission(ctx, "guests.write") && list.length > 0 && (
          <p className="case-none pick-file">
            <a href={`/dashboard/front-office/registration/export?from=${period.from}&to=${period.to}`} download>
              Save as a file
            </a>
            , with the full document numbers. Keep it safe.
          </p>
        )}
      </WorkCard>
    </div>
  );
}

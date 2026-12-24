import { showDate } from "@/lib/display";
import Link from "next/link";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate } from "@/features/availability/villa-availability";
import { registrationExport, stayTaxSettings } from "@/features/stay-tax/stay-tax";
import { missingFields, monthRange, periodOf } from "@/features/stay-tax/stay-tax-pure";
import { getWorkTools } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "Guest registration" };
export const dynamic = "force-dynamic";

const field = "min-h-[44px] rounded-md border border-line-soft bg-surface px-3 text-sm";

export default async function GuestRegistrationPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "bookings.write")) return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  const organizationId = await requireOrgId();
  const on = (await getWorkTools(organizationId)).stayTax;
  const sp = await searchParams;
  const month = monthRange(baliDate().slice(0, 7))!;
  const lastDay = new Date(Date.parse(`${month.to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const period = periodOf(sp.from ?? "", sp.to ?? "") ?? { from: month.from, to: lastDay };

  const header = (
    <div className="page-header">
      <div className="left">
        <div className="crumb">
          <Link href="/dashboard/front-office/arrivals">Front office</Link> / <span>Guest registration</span>
        </div>
        <h1>Guest registration</h1>
        <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
          Details of the guests who arrive, kept for your records and reports. Nothing is sent to any authority from here.
        </p>
      </div>
    </div>
  );
  if (!on) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Card padding="default">
          <h2 className="text-[16px] font-medium m-0">Prepared, and switched off</h2>
          <p className="text-[14px] text-ink-2 m-0 mt-2">
            Which guest details you must keep and report is a question for your adviser. A director or finance manager switches this on under Finance, Taxes, Stay taxes, after that answer.
          </p>
        </Card>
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

  return (
    <div className="flex flex-col gap-6">
      {header}
      <Card padding="default">
        <div className="flex flex-wrap items-end justify-between gap-3 text-[13px]">
          <form method="get" className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              Arriving from
              <input type="date" name="from" defaultValue={period.from} className={field} />
            </label>
            <label className="flex flex-col gap-1">
              to
              <input type="date" name="to" defaultValue={period.to} className={field} />
            </label>
            <button type="submit" className="btn btn-secondary btn-sm min-h-[44px]">Show</button>
          </form>
          {hasPermission(ctx, "guests.write") && stays.size > 0 && (
            <a className="btn btn-secondary btn-sm min-h-[44px] inline-flex items-center" href={`/dashboard/front-office/registration/export?from=${period.from}&to=${period.to}`} download>
              Export with document numbers
            </a>
          )}
        </div>
      </Card>
      <Card padding="none" overflowHidden>
        {rows === null ? (
          <p role="alert" className="p-4 m-0 text-[13px] text-danger">The list could not be loaded. Reload the page.</p>
        ) : stays.size === 0 ? (
          <p className="p-4 m-0 text-[13px] text-ink-2">No confirmed arrivals in this period.</p>
        ) : (
          <ul className="m-0 p-0 list-none">
            {[...stays.values()].map((s) => (
              <li key={s.code} className="px-4 py-3 border-t border-line-soft flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <div className="min-w-0">
                  <div className="font-medium break-words">{s.villa ?? "Villa"} · {s.code}</div>
                  <div className="text-ink-2">arrives {showDate(s.checkIn)} · {s.guests} {s.guests === 1 ? "guest" : "guests"} recorded</div>
                </div>
                <div className="flex items-center gap-2">
                  <HandoffBadge tone={s.guests === 0 || s.incomplete ? "warn" : "ok"}>
                    {s.guests === 0 ? "Nothing recorded" : s.incomplete ? `${s.incomplete} incomplete` : "Recorded"}
                  </HandoffBadge>
                  <Link href={`/dashboard/bookings/${s.bookingId}/registration`} className="btn btn-secondary btn-sm min-h-[44px] inline-flex items-center">
                    Open
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

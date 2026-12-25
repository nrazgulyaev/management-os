import { showDate } from "@/lib/display";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { GuestRegistrationButton, type GuestFormValues } from "@/components/stay-tax/guest-registration-modal";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { registrationOfBooking, stayTaxSettings } from "@/features/stay-tax/stay-tax";
import { GUEST_FIELDS, ID_TYPES, maskedNumber, missingFields } from "@/features/stay-tax/stay-tax-pure";
import { getWorkTools } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Guest registration" };
export const dynamic = "force-dynamic";

export default async function BookingRegistrationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "bookings.write")) return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  const organizationId = await requireOrgId();
  if (!(await getWorkTools(organizationId)).stayTax) {
    return (
      <Card padding="default">
        <p className="m-0 text-[14px]">
          Guest registration is prepared and switched off. <Link href="/dashboard/front-office/registration" className="text-accent underline">More about it</Link>
        </p>
      </Card>
    );
  }
  const data = await safeQuery("registration.booking", registrationOfBooking(organizationId, id), undefined, 8000);
  if (data === null) notFound();
  if (!data) return <p role="alert" className="text-[13px] text-danger">The guests could not be loaded. Reload the page.</p>;
  const settings = await stayTaxSettings(organizationId);
  const { booking: b, guests, scan } = data;

  const blank: GuestFormValues = { isPrimary: false, kind: "adult", fullName: "", nationality: "", idType: "", dateOfBirth: "", arrivalDate: b.checkIn, departureDate: b.checkOut };
  const hasPrimary = guests.some((g) => g.isPrimary);
  // The first guest starts from what we already know about the booker.
  const first: GuestFormValues = {
    ...blank,
    isPrimary: true,
    fullName: scan?.fullName ?? b.guestName ?? "",
    nationality: scan?.nationality ?? b.guestNationality ?? "",
    idType: scan?.idType && scan.idType in ID_TYPES ? (scan.idType as GuestFormValues["idType"]) : "",
  };
  const party = (b.adults ?? 0) + (b.children ?? 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/bookings">Bookings</Link> / <Link href={`/dashboard/bookings/${b.id}`}>{b.code}</Link> / <span>Registration</span>
          </div>
          <h1>Guest registration</h1>
          <p className="text-[13px] text-ink-3 mt-2">
            {b.villa ?? "Villa"} · {showDate(b.checkIn)} to {showDate(b.checkOut)} · {guests.length} recorded{party ? ` of ${party} booked` : ""}
          </p>
        </div>
      </div>

      {data.uploadedDocs > 0 && (
        <p className="m-0 text-[13px] text-ink-2">
          The guest uploaded {data.uploadedDocs} ID {data.uploadedDocs === 1 ? "file" : "files"}. Open them under{" "}
          <Link href={`/dashboard/bookings/${b.id}`} className="text-accent underline">the booking&apos;s guests</Link> and copy the details here.
        </p>
      )}

      <Card padding="none" overflowHidden>
        {guests.length === 0 ? (
          <p className="p-4 m-0 text-[13px] text-ink-2">No guest recorded yet.</p>
        ) : (
          <ul className="m-0 p-0 list-none">
            {guests.map((g) => {
              const number = maskedNumber(g.idLast4);
              const missing = g.purged
                ? []
                : missingFields({ fullName: g.fullName, nationality: g.nationality, idType: g.idType, idNumber: number, dateOfBirth: g.dateOfBirth, arrivalDate: g.arrivalDate, departureDate: g.departureDate }, settings.requiredFields);
              return (
                <li key={g.id} className="px-4 py-3 border-t border-line-soft flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <div className="min-w-0">
                    <div className="font-medium break-words">{g.fullName}{g.kind === "child" ? " (child)" : ""}</div>
                    <div className="text-ink-2 break-words">
                      {[g.nationality, g.idType ? (ID_TYPES[g.idType as keyof typeof ID_TYPES] ?? g.idType) : null, number, g.dateOfBirth ? `born ${g.dateOfBirth}` : null].filter(Boolean).join(" · ") || "Only the name"}
                    </div>
                    {g.purged && <div className="text-ink-tertiary">Number and birth date removed after the retention period.</div>}
                    {missing.length > 0 && <HandoffBadge tone="warn">Missing: {missing.map((f) => GUEST_FIELDS[f].toLowerCase()).join(", ")}</HandoffBadge>}
                  </div>
                  <GuestRegistrationButton
                    bookingId={b.id}
                    buttonLabel="Edit"
                    numberOnFile={number}
                    scannedLast4={scan?.numberLast4 ?? null}
                    values={{
                      guestId: g.id,
                      isPrimary: g.isPrimary,
                      kind: g.kind === "child" ? "child" : "adult",
                      fullName: g.fullName,
                      nationality: g.nationality ?? "",
                      idType: (g.idType as GuestFormValues["idType"]) ?? "",
                      dateOfBirth: g.dateOfBirth ?? "",
                      arrivalDate: g.arrivalDate ?? b.checkIn,
                      departureDate: g.departureDate ?? b.checkOut,
                    }}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <div>
        <GuestRegistrationButton bookingId={b.id} buttonLabel="Add a guest" numberOnFile="" scannedLast4={hasPrimary ? null : (scan?.numberLast4 ?? null)} values={hasPrimary ? blank : first} />
      </div>
    </div>
  );
}

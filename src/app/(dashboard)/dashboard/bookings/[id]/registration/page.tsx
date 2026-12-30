import { showDate } from "@/lib/display";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { GuestRegistrationButton, type GuestFormValues } from "@/components/stay-tax/guest-registration-modal";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { registrationOfBooking, stayTaxSettings } from "@/features/stay-tax/stay-tax";
import { GUEST_FIELDS, ID_TYPES, maskedNumber, missingFields } from "@/features/stay-tax/stay-tax-pure";
import { getWorkTools } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { stayDay } from "@/lib/stay-dates";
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
      <div className="work">
        <WorkHead crumb={{ href: `/dashboard/bookings/${id}`, label: "Booking" }} title="Guest registration" />
        <WorkEmpty photo="villa-hillside" title="Prepared, and switched off" actions={<Link className="btn" href="/dashboard/front-office/registration">Read more</Link>}>
          Ask your adviser first which guest details you must keep.
        </WorkEmpty>
      </div>
    );
  }
  const data = await safeQuery("registration.booking", registrationOfBooking(organizationId, id), undefined, 8000);
  if (data === null) notFound();
  if (!data) return <p role="alert" className="case-none">The guests did not load. Reload the page.</p>;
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
    <div className="work">
      <WorkHead
        crumb={{ href: `/dashboard/bookings/${b.id}`, label: `Booking ${b.code}` }}
        title="Guest registration"
        lead={`${b.villa ?? "Villa"}, ${stayDay(b.checkIn)} to ${stayDay(b.checkOut)}. ${guests.length}${party ? ` of ${party}` : ""} ${party === 1 || (!party && guests.length === 1) ? "guest" : "guests"} written down.`}
        actions={<GuestRegistrationButton bookingId={b.id} buttonLabel="Add a guest" className="btn btn-primary" numberOnFile="" scannedLast4={hasPrimary ? null : (scan?.numberLast4 ?? null)} values={hasPrimary ? blank : first} />}
      />
      <WorkCard
        title="Guests"
        count={guests.length || undefined}
        note={
          data.uploadedDocs > 0 ? (
            <>
              The guest sent {data.uploadedDocs} {data.uploadedDocs === 1 ? "photo" : "photos"} of documents. Open them in <Link href={`/dashboard/bookings/${b.id}`}>the booking</Link> and copy the details here.
            </>
          ) : undefined
        }
      >
        {guests.length === 0 ? (
          <p className="case-none">Nobody is written down yet. Start with the person who booked: we fill in what we already know.</p>
        ) : (
          <ul className="stays runs">
            {guests.map((g) => {
              const number = maskedNumber(g.idLast4);
              const missing = g.purged
                ? []
                : missingFields({ fullName: g.fullName, nationality: g.nationality, idType: g.idType, idNumber: number, dateOfBirth: g.dateOfBirth, arrivalDate: g.arrivalDate, departureDate: g.departureDate }, settings.requiredFields);
              return (
                <li key={g.id}>
                  <div className="who">
                    <b>{g.fullName}</b>
                    <small>{[g.kind === "child" ? "Child" : null, g.nationality].filter(Boolean).join(", ")}</small>
                  </div>
                  <div className="said">
                    {[g.idType ? (ID_TYPES[g.idType as keyof typeof ID_TYPES] ?? g.idType) : null, number, g.dateOfBirth ? `born ${showDate(g.dateOfBirth)}` : null].filter(Boolean).join(", ") || "Only the name"}
                    {g.purged && <small>The number and the birth date were removed after the time you keep them.</small>}
                    {missing.length > 0 && <small>Missing: {missing.map((f) => GUEST_FIELDS[f].toLowerCase()).join(", ")}</small>}
                  </div>
                  <StateDot tone={missing.length ? "warn" : "ok"}>{missing.length ? "Not complete" : "Complete"}</StateDot>
                  <div className="at">
                    <GuestRegistrationButton
                      bookingId={b.id}
                      buttonLabel="Change"
                      className="btn btn-ghost btn-sm"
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
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

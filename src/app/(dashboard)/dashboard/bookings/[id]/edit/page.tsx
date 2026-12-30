import { notFound } from "next/navigation";
import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkHead } from "@/components/dashboard/work-page";
import { BookingForm } from "@/features/bookings/form";
import { getBookingById, listBookings } from "@/features/bookings/services";
import { listVillas } from "@/features/villas/services";
import { listBookingChannels } from "@/features/channels/services";
import { listGuests } from "@/features/guests/services";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Edit booking" };
export const dynamic = "force-dynamic";

export default async function EditBookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [b, villas, channels, guests] = await Promise.all([
    getBookingById(id),
    listVillas(),
    listBookingChannels(),
    listGuests(),
  ]);
  if (!b) {
    // Touch listBookings to keep service stable in mock-only mode (no-op cost)
    await listBookings();
    notFound();
  }

  return (
    <div className="work">
      <WorkHead crumb={{ href: `/dashboard/bookings/${b.id}`, label: `Booking ${b.bookingCode}` }} title="Change the booking" lead="New dates are checked against the calendar when you save." />
      <DbStatusNotice />
      <div className="sheet-form">
        <BookingForm
          mode="edit"
          villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))}
          channels={channels.map((c) => ({ id: c.id, label: c.name, key: c.key }))}
          guests={guests.map((g) => ({ id: g.id, label: g.fullName }))}
          defaults={{
            id: b.id,
            villaId: b.villaId,
            channelId: b.channelId,
            guestId: b.guestId,
            bookingCode: b.bookingCode,
            sourceReference: b.sourceReference,
            status: b.status,
            checkIn: b.checkIn,
            checkOut: b.checkOut,
            adults: b.adults,
            children: b.children,
            currency: b.currency,
            grossAmount: b.grossAmount,
            cleaningFeeAmount: b.cleaningFeeAmount,
            channelFeeAmount: b.channelFeeAmount,
            paymentFeeAmount: b.paymentFeeAmount,
            notes: b.notes,
          }}
          cancelHref={`/dashboard/bookings/${b.id}`}
        />
      </div>
    </div>
  );
}

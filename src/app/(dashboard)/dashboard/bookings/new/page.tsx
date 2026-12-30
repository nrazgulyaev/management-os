import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkHead } from "@/components/dashboard/work-page";
import { listVillas } from "@/features/villas/services";
import { listBookingChannels } from "@/features/channels/services";
import { listGuests } from "@/features/guests/services";
import { BookingForm } from "./form";

export const metadata = { title: "New booking" };
export const dynamic = "force-dynamic";

const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

/** `?villa&checkIn&checkOut` fills the form: the calendar opens it for chosen nights. */
export default async function NewBookingPage({ searchParams }: { searchParams: Promise<{ villa?: string; checkIn?: string; checkOut?: string }> }) {
  const sp = await searchParams;
  const [villas, channels, guests] = await Promise.all([listVillas(), listBookingChannels(), listGuests()]);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="New booking"
        lead="For a stay that did not come from a platform by itself: a direct guest, an agent, a call."
        actions={
          <Link href="/dashboard/bookings/new-by-type" className="btn">
            Let us pick the villa
          </Link>
        }
      />
      <DbStatusNotice />
      <div className="sheet-form">
        <BookingForm
          mode="create"
          defaults={{ villaId: villas.find((v) => v.id === sp.villa)?.id, checkIn: day(sp.checkIn), checkOut: day(sp.checkOut) }}
          villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))}
          channels={channels.map((c) => ({ id: c.id, label: c.name, key: c.key }))}
          guests={guests.map((g) => ({ id: g.id, label: g.fullName }))}
        />
      </div>
    </div>
  );
}

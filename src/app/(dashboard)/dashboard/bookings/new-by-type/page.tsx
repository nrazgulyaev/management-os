import { WorkHead } from "@/components/dashboard/work-page";
import { listBookingChannels } from "@/features/channels/services";
import { NewByTypeForm } from "./form";

export const metadata = { title: "Booking by villa type" };
export const dynamic = "force-dynamic";

export default async function NewByTypePage() {
  const channels = await listBookingChannels().catch(() => []);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/bookings", label: "Bookings" }} title="Booking by villa type" lead="Choose the dates and the kind of villa. We take a free one and check the calendar once more before saving." />
      <NewByTypeForm channels={channels.map((c) => ({ id: c.id, label: c.name }))} />
    </div>
  );
}

import { WorkHead } from "@/components/dashboard/work-page";
import { listBookingChannels } from "@/features/channels/services";
import { NewByTypeForm } from "./form";

export const metadata = { title: "Book a free villa" };
export const dynamic = "force-dynamic";

export default async function NewByTypePage() {
  const channels = await listBookingChannels().catch(() => []);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/bookings", label: "Bookings" }} title="Book a free villa" lead="Choose the dates and the pool. The system picks one villa for the whole stay and checks the calendar once more before saving." />
      <NewByTypeForm channels={channels.map((c) => ({ id: c.id, label: c.name }))} />
    </div>
  );
}

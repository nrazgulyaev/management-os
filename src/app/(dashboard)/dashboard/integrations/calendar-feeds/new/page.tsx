import { asc } from "drizzle-orm";
import { WorkHead } from "@/components/dashboard/work-page";
import { CalendarFeedForm } from "@/components/integrations/feed-form";
import { safeList } from "@/features/system/db-health";
import { listVillas } from "@/features/villas/services";
import { getDb } from "@/lib/db/client";
import { bookingChannels } from "@/lib/db/schema/bookings";

export const metadata = { title: "New calendar link" };
export const dynamic = "force-dynamic";

async function listChannels() {
  const db = getDb();
  if (!db) return [];
  const result = await safeList("listBookingChannels", () => db.select().from(bookingChannels).orderBy(asc(bookingChannels.name)));
  return result.value.map((c) => ({ id: c.id, label: c.name }));
}

export default async function NewCalendarFeedPage() {
  const [villas, channels] = await Promise.all([listVillas(), listChannels()]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/integrations/calendar-feeds", label: "Manage links" }} title="New calendar link" lead="We read this calendar by ourselves and put its stays on ours, so the same nights are not sold twice." />
      <div className="sheet-form">
        <CalendarFeedForm villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))} channels={channels} cancelHref="/dashboard/integrations/calendar-feeds" />
      </div>
    </div>
  );
}

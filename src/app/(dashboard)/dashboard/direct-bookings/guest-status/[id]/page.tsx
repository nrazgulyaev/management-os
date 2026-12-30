import Link from "next/link";
import { notFound } from "next/navigation";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { AdminQueueNotificationForm, RebuildSnapshotButton } from "@/components/direct-booking/guest-status-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getAdminSnapshotById } from "@/features/direct-booking/guest-messages";
import { staysOfHolds } from "@/features/direct-booking/services";
import { stageSaid } from "@/features/direct-booking/words";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";
import { HOME, stayWhen } from "../../_rows";

export const metadata = { title: "Guest's page" };
export const dynamic = "force-dynamic";

export default async function GuestStatusDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const s = await getAdminSnapshotById(id);
  if (!s) notFound();
  const [stays, ctx] = await Promise.all([staysOfHolds(organizationId, [s.holdId]), getCurrentUserContext()]);
  const stay = stays.get(s.holdId);
  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: `${HOME}/guest-status`, label: "What guests see" }}
        title={stay?.guest ?? s.villaLabel ?? "Guest without a name"}
        lead={stay ? `${stay.villa}, ${stayWhen(stay)}` : undefined}
        actions={hasPermission(ctx, "direct_booking.guest_notifications.write") && <RebuildSnapshotButton holdId={s.holdId} />}
      />
      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="The page says now">
            <p className="set-quote">{s.headline}</p>
          </WorkCard>
          {hasPermission(ctx, "direct_booking.guest_notifications.write") && (
            <WorkCard title="Add a note for the guest" note="It appears on the guest's page. Write it as you would write to the guest.">
              <AdminQueueNotificationForm holdId={s.holdId} />
            </WorkCard>
          )}
        </main>
        <aside className="case-side">
          <section>
            <h2>State</h2>
            <b>{stageSaid(s.publicStage).label}</b>
            <p>Changed {stayMoment(s.updatedAt)}</p>
          </section>
          <section>
            <h2>Belongs to</h2>
            <div className="ways">
              <Link href={`${HOME}/${s.holdId}`}>Held dates</Link>
              {s.requestId && <Link href={`${HOME}/requests/${s.requestId}`}>Request</Link>}
              {s.depositId && <Link href={`${HOME}/deposits/${s.depositId}`}>Payment</Link>}
              {s.bookingId && <Link href={`/dashboard/bookings/${s.bookingId}`}>Booking</Link>}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

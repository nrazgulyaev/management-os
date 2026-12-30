import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { AdminMarkReadButton, AdminReplyForm, AdminSetThreadStatusButton } from "@/components/direct-booking/guest-status-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getAdminThreadById } from "@/features/direct-booking/guest-messages";
import { staysOfHolds } from "@/features/direct-booking/services";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";
import { HOME, stayWhen } from "../../_rows";

export const metadata = { title: "Talk with a guest" };
export const dynamic = "force-dynamic";

export default async function GuestMessageThreadPage({ params }: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await params;
  notFoundUnlessUuid(threadId);
  const organizationId = await requireOrgId();
  const data = await getAdminThreadById(threadId);
  if (!data) notFound();
  const { thread, messages } = data;
  const [stays, ctx] = await Promise.all([staysOfHolds(organizationId, [thread.holdId]), getCurrentUserContext()]);
  const stay = thread.holdId ? stays.get(thread.holdId) : undefined;
  const guest = stay?.guest ?? "Guest";
  const canWrite = hasPermission(ctx, "direct_booking.guest_messages.write");
  const canManage = hasPermission(ctx, "direct_booking.guest_messages.manage");

  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: `${HOME}/messages`, label: "Messages" }}
        title={stay?.guest ?? "Guest without a name"}
        lead={stay ? `${stay.villa}, ${stayWhen(stay)}` : undefined}
        actions={
          (
            <>
              {thread.staffUnreadCount > 0 && <AdminMarkReadButton threadId={thread.id} />}
              {canManage && thread.status !== "archived" && <AdminSetThreadStatusButton threadId={thread.id} status="archived" label="Archive" />}
              {canManage && (thread.status === "open" ? <AdminSetThreadStatusButton threadId={thread.id} status="closed" label="Close" /> : <AdminSetThreadStatusButton threadId={thread.id} status="open" label="Open again" />)}
            </>
          )
        }
      />
      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="Talk" aside={thread.status !== "open" && <StateDot tone="quiet">{thread.status === "closed" ? "Closed" : "In the archive"}</StateDot>}>
            {messages.length === 0 ? (
              <p className="case-none">No messages yet.</p>
            ) : (
              <ol className="talk">
                {messages.map((m) => (
                  <li key={m.id} data-them={m.authorType !== "staff" || undefined} data-inside={m.visibility === "internal_only" || undefined}>
                    <small>
                      <b>{m.authorType === "staff" ? "Team" : m.authorType === "system" ? "Automatic" : guest}</b> {stayMoment(m.createdAt)}
                      {m.visibility === "internal_only" && ", only the team sees this"}
                    </small>
                    <p>{m.bodyRedacted}</p>
                    {m.body !== m.bodyRedacted && (
                      <details>
                        <summary>Show the hidden part</summary>
                        <p>{m.body}</p>
                      </details>
                    )}
                  </li>
                ))}
              </ol>
            )}
            {thread.status === "open" ? canWrite && <AdminReplyForm threadId={thread.id} /> : <p className="case-none">Open the talk again to answer.</p>}
          </WorkCard>
        </main>
        <aside className="case-side">
          <section>
            <h2>About</h2>
            <div className="ways">
              {thread.requestId && <Link href={`${HOME}/requests/${thread.requestId}`}>Request</Link>}
              {thread.holdId && <Link href={`${HOME}/${thread.holdId}`}>Held dates</Link>}
              {thread.bookingId && <Link href={`/dashboard/bookings/${thread.bookingId}`}>Booking</Link>}
            </div>
          </section>
          <section>
            <h2>Last words</h2>
            <p>{thread.lastGuestMessageAt ? `Guest: ${stayMoment(thread.lastGuestMessageAt)}` : "The guest has not written"}</p>
            <p>{thread.lastStaffMessageAt ? `Team: ${stayMoment(thread.lastStaffMessageAt)}` : "Nobody has answered yet"}</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

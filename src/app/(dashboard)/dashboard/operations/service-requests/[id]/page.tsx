import Link from "next/link";
import { notFound } from "next/navigation";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { ServiceRequestActions } from "@/components/operations/service-request-actions";
import { requireOrgId } from "@/features/auth/require-org";
import { prioritySaid, requestSaid } from "@/features/operations/ops-words";
import { listServiceRequests } from "@/features/operations/services";
import { humanize } from "@/lib/display";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const dynamic = "force-dynamic";
export const metadata = { title: "Guest request" };

export default async function ServiceRequestDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  // Org-scoped list, so a request of another company is simply not found.
  const organizationId = await requireOrgId();
  const sr = (await listServiceRequests({ limit: 1000, organizationId })).find((r) => r.id === id);
  if (!sr) notFound();
  const doors = [
    sr.villaId && { href: `/dashboard/villas/${sr.villaId}`, label: "Villa" },
    sr.bookingId && { href: `/dashboard/bookings/${sr.bookingId}`, label: "Booking" },
    sr.guestId && { href: `/dashboard/guests/${sr.guestId}`, label: "Guest" },
    sr.taskId && { href: `/dashboard/operations/tasks/${sr.taskId}`, label: "Task" },
  ].filter((d) => d !== null && d !== "");

  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: "/dashboard/operations/service-requests", label: "Guest requests" }}
        title={sr.title}
        lead={[sr.villaCode, humanize(sr.requestType), sr.requestCode].filter(Boolean).join(", ")}
        actions={<ServiceRequestActions id={sr.id} status={sr.status} />}
      />
      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="What the guest wrote">{sr.message ? <p className="case-text">{sr.message}</p> : <p className="case-none">No message, only the title.</p>}</WorkCard>
        </main>
        <aside className="case-side">
          <section>
            <h2>State</h2>
            <b>{requestSaid(sr.status).label}</b>
            <p>Asked {stayMoment(sr.createdAt)}</p>
          </section>
          <section>
            <h2>When they want it</h2>
            <b>{sr.preferredTime ? stayMoment(sr.preferredTime) : "Any time"}</b>
            <p>{prioritySaid(sr.priority)}</p>
          </section>
          {doors.length > 0 && (
            <section>
              <h2>Belongs to</h2>
              <div className="ways">
                {doors.map((d) => (
                  <Link key={d.href} href={d.href}>
                    {d.label}
                  </Link>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

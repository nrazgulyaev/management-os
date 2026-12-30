import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { OperationsRowActions } from "@/components/dashboard/operations/operations-row-actions";
import { ServiceRequestAddButton } from "@/components/operations/service-request-add-button";
import { requireOrgId } from "@/features/auth/require-org";
import { prioritySaid, requestSaid } from "@/features/operations/ops-words";
import { listServiceRequests } from "@/features/operations/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { humanize } from "@/lib/display";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Guest requests" };
export const dynamic = "force-dynamic";

export default async function ServiceRequestsPage() {
  const organizationId = await requireOrgId();
  const [requests, villas] = await Promise.all([listServiceRequests({ limit: 200, organizationId }), listVillas()]);
  const nameOf = new Map(villas.map((v) => [v.id, v.name]));
  const photos = await getVillaHeroUrls([...new Set(requests.flatMap((r) => (r.villaId ? [r.villaId] : [])))]).catch((): Record<string, string> => ({}));
  const add = <ServiceRequestAddButton villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }))} />;
  const fresh = requests.filter((r) => r.status === "new");
  const over = requests.filter((r) => r.status === "completed" || r.status === "cancelled");
  const work = requests.filter((r) => !fresh.includes(r) && !over.includes(r));
  const urgent = [...fresh, ...work].filter((r) => r.priority === "urgent" || r.priority === "high").length;

  const row = (r: (typeof requests)[number]) => {
    const state = requestSaid(r.status);
    const hot = r.priority === "urgent" || r.priority === "high";
    return (
      <li key={r.id} data-past={over.includes(r) || undefined}>
        <VillaThumb url={r.villaId ? photos[r.villaId] : undefined} code={r.villaCode} />
        <div className="who">
          <Link href={`/dashboard/operations/service-requests/${r.id}`}>{r.title}</Link>
          <small>{[(r.villaId && nameOf.get(r.villaId)) || r.villaCode || "No villa", humanize(r.requestType), hot && prioritySaid(r.priority)].filter(Boolean).join(", ")}</small>
        </div>
        <div className="when">
          <b>{r.preferredTime ? stayMoment(r.preferredTime) : "Any time"}</b>
          <small>Asked {stayMoment(r.createdAt)}</small>
        </div>
        <StateDot tone={state.tone}>{state.label}</StateDot>
        <div className="menu">
          <OperationsRowActions
            kind="service_request"
            row={{
              id: r.id,
              displayName: r.title,
              detailHref: `/dashboard/operations/service-requests/${r.id}`,
              values: {
                title: r.title,
                message: r.message ?? "",
                requestType: r.requestType,
                priority: r.priority,
                villaId: r.villaId ?? "",
                bookingId: r.bookingId ?? "",
                guestId: r.guestId ?? "",
                preferredTime: r.preferredTime ?? "",
              },
            }}
          />
        </div>
      </li>
    );
  };

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/operations", label: "Operations" }} title="Guest requests" lead="What guests asked for during the stay, and when they want it." actions={requests.length > 0 && add} />
      {requests.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="Nobody asked for anything" actions={add}>
          When a guest asks for something in the guest cabinet or in a chat, the request appears here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Not answered", value: fresh.length, sub: fresh.length > 0 ? "Accept or decline" : "Every guest has an answer" }}
            rest={[
              { label: "In work", value: work.length, sub: "Accepted by the team" },
              { label: "Important", value: urgent, sub: "Start with these", tone: urgent > 0 ? "danger" : undefined },
              { label: "Done", value: over.length, sub: "With cancelled ones" },
            ]}
          />
          <WorkCard title="Requests" count={requests.length}>
            {[
              { title: "New", rows: fresh },
              { title: "In work", rows: work },
            ]
              .filter((g) => g.rows.length > 0)
              .map((g) => (
                <section key={g.title} className="work-group">
                  <h3>
                    {g.title} <span>{g.rows.length}</span>
                  </h3>
                  <ul className="stays repairs">{g.rows.map(row)}</ul>
                </section>
              ))}
            {over.length > 0 && (
              <details className="work-group" open={fresh.length + work.length === 0}>
                <summary>
                  Done <span>{over.length}</span>
                </summary>
                <ul className="stays repairs">{over.map(row)}</ul>
              </details>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}

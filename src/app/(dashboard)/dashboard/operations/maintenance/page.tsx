import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { groupRepairs, repairDeadline, repairState } from "@/features/maintenance/repair-words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { humanize } from "@/lib/display";
import { stayMoment } from "@/lib/stay-dates";
import { MaintenanceAddButton } from "@/components/operations/maintenance-add-button";
import { listMaintenanceTickets } from "@/features/operations/services";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { requireOrgId } from "@/features/auth/require-org";
import { OperationsRowActions } from "@/components/dashboard/operations/operations-row-actions";
import { compareByUrgency } from "@/features/maintenance/triage-pure";

export const metadata = { title: "Repairs" };
export const dynamic = "force-dynamic";

export default async function MaintenancePage() {
  const organizationId = await requireOrgId();
  const [tickets, villas, projects] = await Promise.all([
    listMaintenanceTickets({ limit: 200, organizationId }),
    listVillas(),
    listProjects(),
  ]);
  // Most urgent open tickets first (triage level, then least SLA time left).
  const nowMs = Date.now();
  tickets.sort((a, b) => compareByUrgency(a, b, nowMs));
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const photos = await getVillaHeroUrls([...new Set(tickets.flatMap((t) => (t.villaId ? [t.villaId] : [])))]).catch(
    (): Record<string, string> => ({}),
  );
  const now = new Date(nowMs);
  const groups = groupRepairs(tickets, now);
  const count = (id: string) => groups.find((g) => g.id === id)?.tickets.length ?? 0;
  const late = count("late");
  const open = late + count("open");
  const unsorted = groups.flatMap((g) => (g.id === "done" ? [] : g.tickets)).filter((t) => !t.triageLevel).length;
  const onOwner = groups.flatMap((g) => (g.id === "done" ? [] : g.tickets)).filter((t) => t.ownerChargeable).length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations", label: "Operations" }}
        title="Repairs"
        lead="The most urgent ones come first."
        actions={<MaintenanceAddButton villas={villaOpts} projects={projectOpts} />}
      />
      <DbStatusNotice />
      {tickets.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="Nothing is broken" actions={<Link className="btn btn-primary" href="/dashboard/operations/maintenance/new">New repair</Link>}>
          When a guest or a cleaner reports a fault, it appears here with the villa, the deadline and who is on it.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Open repairs",
              value: open,
              share: open > 0 ? (open - late) / open : 1,
              sub: open === 0 ? "Everything is fixed" : late > 0 ? `${open - late} of ${open} still in time` : "All in time",
            }}
            rest={[
              { label: "Past the deadline", value: late, sub: late > 0 ? "start with these" : "none", tone: late > 0 ? "danger" : undefined },
              { label: "Not sorted yet", value: unsorted, sub: "urgency not confirmed", tone: unsorted > 0 ? "danger" : undefined },
              { label: "Owner pays", value: onOwner, sub: "goes into the statement" },
            ]}
          />
          <WorkCard title="All repairs" count={tickets.length}>
            {groups.map((g) => {
              return (
                <div className="work-group" key={g.id}>
                  <h3>
                    {g.label} <span>{g.tickets.length}</span>
                  </h3>
                <ul className="stays repairs">
                  {g.tickets.map((t) => {
                    const due = repairDeadline(t, now);
                    const state = repairState(t.status);
                    return (
                      <li key={t.id} data-past={g.id === "done" || undefined}>
                        <VillaThumb url={t.villaId ? photos[t.villaId] : undefined} code={t.villaCode} />
                        <div className="who">
                          <Link href={`/dashboard/operations/maintenance/${t.id}`}>{t.title}</Link>
                          <small>{[t.villaCode, humanize(t.issueCategory), t.ticketCode].filter(Boolean).join(" · ")}</small>
                        </div>
                        <div className="when">
                          <b data-late={due?.late || undefined}>{due ? due.label : "Done"}</b>
                          <small>
                            {due ? "Reported" : "Fixed"} {stayMoment(due ? t.reportedAt : (t.resolvedAt ?? t.closedAt ?? t.reportedAt))}
                          </small>
                        </div>
                        <StateDot tone={state.tone}>{state.label}</StateDot>
                        <div className="menu">
                          <OperationsRowActions
                            kind="maintenance"
                            row={{
                              id: t.id,
                              displayName: t.title,
                              detailHref: `/dashboard/operations/maintenance/${t.id}`,
                              values: {
                                title: t.title,
                                description: t.description ?? "",
                                issueCategory: t.issueCategory,
                                severity: t.severity,
                                villaId: t.villaId ?? "",
                                projectId: t.projectId ?? "",
                                ownerChargeable: t.ownerChargeable,
                                estimatedCostMinor: t.estimatedCostMinor != null ? String(t.estimatedCostMinor) : "",
                                currency: t.currency ?? "",
                              },
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
                </div>
              );
            })}
          </WorkCard>
        </>
      )}
    </div>
  );
}

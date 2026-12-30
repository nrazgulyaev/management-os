import { humanize } from "@/lib/display";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { repairDeadline, repairState } from "@/features/maintenance/repair-words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { stayMoment } from "@/lib/stay-dates";
import { MaintenanceStatusActions } from "@/components/operations/maintenance-status-actions";
import { MaintenanceAssignDropdown } from "@/components/operations/maintenance-assign";
import { AttachmentUploader } from "@/components/attachments/attachment-uploader";
import { AttachmentGallery } from "@/components/attachments/attachment-gallery";
import { getMaintenanceTicketById } from "@/features/operations/services";
import { listMaintenanceTicketAttachments } from "@/features/attachments/services";
import { listAppUsers } from "@/features/auth/users-service";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { formatMoneyMinor } from "@/lib/money";
import { MaintenanceTriagePanel } from "@/components/operations/maintenance-triage-panel";
import { suggestTriageForTicket } from "@/features/maintenance/triage-service";
import { isTriageLevel } from "@/features/maintenance/triage-pure";
import { requireOrgId } from "@/features/auth/require-org";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Repair" };
export const dynamic = "force-dynamic";

export default async function MaintenanceTicketDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const ticket = await getMaintenanceTicketById(id);
  if (!ticket) notFound();
  const ctx = await getCurrentUserContext();
  const canUpload = hasPermission(ctx, "attachments.write");
  const canAssign = hasPermission(ctx, "operations.assign");
  const canTriage = hasPermission(ctx, "maintenance.write");
  const suggestion = await suggestTriageForTicket(ticket, await requireOrgId());
  const ticketOpen = !["resolved", "closed", "cancelled"].includes(ticket.status);
  const attachments = await listMaintenanceTicketAttachments(id);
  const users = canAssign
    ? (await listAppUsers()).filter((u) => u.status === "active")
    : [];

  const state = repairState(ticket.status);
  const due = repairDeadline(ticket);
  const photo = ticket.villaId
    ? (await getVillaHeroUrls([ticket.villaId]).catch((): Record<string, string> => ({})))[ticket.villaId]
    : undefined;
  const cost = (minor: bigint | null) => (minor !== null && ticket.currency ? formatMoneyMinor(minor, ticket.currency) : null);
  const spent = cost(ticket.actualCostMinor);
  const planned = cost(ticket.estimatedCostMinor);
  const endedAt = ticket.resolvedAt ?? ticket.closedAt;

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Breadcrumb">
        <Link href="/dashboard/operations">Operations</Link>
        <Link href="/dashboard/operations/maintenance">Repairs</Link>
        <span>{ticket.ticketCode}</span>
      </nav>

      <section className="case">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <span className="glass">
            <b>{ticket.villaCode ?? "No villa"}</b>
            {humanize(ticket.issueCategory)}
          </span>
        </div>
        <div className="body">
          <div className="top">
            <div>
              <h1>{ticket.title}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
                {suggestion.guestInHouse && ticketOpen && <span>A guest is in the villa</span>}
                <span>{ticket.assigneeName ?? "Nobody is on it yet"}</span>
              </p>
            </div>
            <div className="sum">
              <b data-none={(!spent && !planned) || undefined}>{spent ?? planned ?? "No cost yet"}</b>
              <span>
                {spent ? "spent" : planned ? "planned" : ""}
                {spent || planned ? ", " : ""}
                {ticket.ownerChargeable ? "the owner pays" : "the company pays"}
              </span>
            </div>
          </div>

          <div className="span">
            <div>
              <small>Reported</small>
              <b>{stayMoment(ticket.reportedAt)}</b>
            </div>
            <div className="run" data-late={due?.late || undefined}>
              <span>{due ? due.label : state.label}</span>
              <i aria-hidden>
                <u className="time">
                  <s style={{ width: `${Math.round((due?.share ?? 1) * 100)}%` }} />
                </u>
              </i>
            </div>
            <div>
              <small>{due ? "Fix by" : "Finished"}</small>
              <b>{due ? stayMoment(due.dueAt) : endedAt ? stayMoment(endedAt) : "No date"}</b>
            </div>
          </div>

          <div className="acts">
            <MaintenanceStatusActions id={ticket.id} status={ticket.status} />
          </div>
        </div>
      </section>

      {ticket.description && (
        <WorkCard title="What happened">
          <p className="case-text">{ticket.description}</p>
        </WorkCard>
      )}

      <div className="work-pair" data-single={!canAssign || undefined}>
        <WorkCard title="How urgent is it">
          <MaintenanceTriagePanel
            ticketId={ticket.id}
            suggestedLevel={suggestion.level}
            suggestedReason={suggestion.reason}
            currentLevel={isTriageLevel(ticket.triageLevel) ? ticket.triageLevel : null}
            currentReason={ticket.triageReason}
            triagedAt={ticket.triageAt}
            disabled={!canTriage || !ticketOpen}
          />
        </WorkCard>
        {canAssign && (
          <WorkCard title="Who fixes it">
            <MaintenanceAssignDropdown
              ticketId={ticket.id}
              ticketStatus={ticket.status}
              currentAssigneeId={ticket.assignedTo}
              currentAssigneeName={ticket.assigneeName}
              users={users.map((u) => ({
                id: u.id,
                fullName: u.fullName,
                email: u.email,
                roles: u.roles,
              }))}
            />
          </WorkCard>
        )}
      </div>

      <WorkCard title="Photos and files" count={attachments.length} aside={canUpload && <AttachmentUploader target="maintenance_ticket" targetId={ticket.id} />}>
        <AttachmentGallery attachments={attachments} emptyLabel="Add a photo before and after the repair. The owner can then see what the money went on." />
      </WorkCard>
    </div>
  );
}

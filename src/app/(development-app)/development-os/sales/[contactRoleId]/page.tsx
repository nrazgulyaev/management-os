import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, MapPin, MessageSquare, Phone } from "lucide-react";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import {
  ProjectDetailTabs,
  type ProjectTab,
} from "@/components/development/project-detail-tabs";
import { InteractionTimeline } from "@/components/development/sales/interaction-timeline";
import { AIDraftReviewList } from "@/components/development/sales/ai-draft-review";
import { CallDebrief } from "@/components/development/sales/call-debrief";
import { LeadStatusControl } from "@/components/development/sales/lead-status-control";
import { LeadReservationContractTab } from "@/components/development/sales/lead-reservation-contract-tab";
import { getLeadDetail } from "@/lib/development/server/leads";
import {
  getContactInteractions,
  getPendingDraftsForContact,
} from "@/lib/development/server/interactions";
import { getContactById } from "@/lib/development/server/contacts";
import { getLeadSalesSnapshot } from "@/lib/development/server/contact-sales";
import { RecordTimeline } from "@/components/ui/primitives";
import { listCrmActivities } from "@/features/crm-activity/services";
import { LogActivityComposer } from "@/components/crm/log-activity-composer";
import { CrmAnnotationsPanel } from "@/components/crm/crm-annotations-panel";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { listDocuments } from "@/features/documents/services";
import { LeadDocumentsTab } from "./_documents-tab";
import { formatDate } from "@/lib/utils";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { LeadNurturePanel } from "@/components/development/sales/nurture-client";
import {
  getContactOptOut,
  listEnrollmentsForLead,
  listSequences,
} from "@/lib/development/server/sales/nurture";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata: Metadata = { title: "Lead · Development OS" };
export const dynamic = "force-dynamic";

const channelIcon: Record<string, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  whatsapp: MessageSquare,
  email: Mail,
  phone: Phone,
  in_person: MapPin,
};

export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ contactRoleId: string }>;
}) {
  const { contactRoleId } = await params;
  notFoundUnlessUuid(contactRoleId);
  const lead = await getLeadDetail(contactRoleId);
  if (!lead) notFound();

  const [
    contact,
    interactions,
    pendingDrafts,
    salesSnapshot,
    crmContact,
    crmLead,
    ctx,
    leadDocuments,
  ] = await Promise.all([
    getContactById(lead.contactId),
    getContactInteractions(lead.contactId),
    getPendingDraftsForContact(lead.contactId),
    getLeadSalesSnapshot(lead.contactId),
    // CRM ACTIVITY TIMELINE (#169) — unified feed for this relationship.
    // Both the contact-level stream and this lead role's own stream
    // (status changes are recorded against the role) are merged, newest
    // first, into one timeline.
    listCrmActivities("contact", lead.contactId).catch(() => []),
    listCrmActivities("lead", lead.roleId).catch(() => []),
    getCurrentUserContext(),
    // Documents tab — docs indexed against this lead's contact (durable key
    // across the lead→buyer promotion). Org-scoped read; never throws the page.
    listDocuments({ entityType: "contact", entityId: lead.contactId }).catch(
      () => [],
    ),
  ]);
  const canManageCrm = ctx.mode === "demo" || ctx.isInternal;
  const orgId = await requireOrgId();
  const [nurtureEnrollments, nurtureSequences, optOut] = await Promise.all([
    safeQuery("nurture.lead", listEnrollmentsForLead(orgId, lead.roleId), []),
    safeQuery("nurture.seqs", listSequences(orgId), []),
    safeQuery("nurture.optout", getContactOptOut(orgId, lead.roleId), null),
  ]);

  const crmActivity = [...crmContact, ...crmLead].sort((a, b) =>
    a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1 : 0,
  );

  const Channel = lead.preferredCommunicationChannel
    ? channelIcon[lead.preferredCommunicationChannel] ?? Mail
    : Mail;

  const tabs: ProjectTab[] = [
    {
      value: "overview",
      label: "Overview",
      content: (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6">
          <div className="flex flex-col gap-5">
            <div>
              <h2 className="section-title">Contact</h2>
              <Card padding="default">
                <h2 className="serif text-[18px] mt-0 mb-3">{lead.fullName}</h2>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Stat label="Email" value={lead.email ?? "—"} icon={<Mail className="w-3 h-3" strokeWidth={1.75} />} />
                  <Stat label="Phone" value={lead.phone ?? "—"} icon={<Phone className="w-3 h-3" strokeWidth={1.75} />} />
                  <Stat label="Channel" value={humanize(lead.preferredCommunicationChannel) ?? "—"} icon={<Channel className="w-3 h-3" strokeWidth={1.75} />} />
                  <Stat label="Language" value={lead.preferredLanguage ?? "—"} />
                  <Stat label="Country" value={lead.countryOfResidence ?? "—"} />
                  <Stat label="Source" value={lead.acquisitionSource ?? lead.sourceCode ?? "—"} />
                </dl>
              </Card>
            </div>

            {lead.projectName && (
              <div>
                <h2 className="section-title">Project of interest</h2>
                <Card padding="default">
                  <h2 className="serif text-[18px] mt-0 mb-3">{lead.projectName}</h2>
                  <div className="flex items-center gap-2 flex-wrap">
                    {lead.unitTypeName && <HandoffBadge tone="info">{lead.unitTypeName}</HandoffBadge>}
                    {lead.agentDisplayName && <HandoffBadge tone="gold">via {lead.agentDisplayName}</HandoffBadge>}
                    {lead.projectSlug && (
                      <Link
                        href={`/development-os/projects/${lead.projectSlug}`}
                        className="btn btn-secondary btn-sm"
                      >
                        Open project
                      </Link>
                    )}
                  </div>
                </Card>
              </div>
            )}

            {lead.notes && (
              <div>
                <h2 className="section-title">Internal notes</h2>
                <Card padding="default">
                  <p className="text-sm text-ink-secondary leading-relaxed whitespace-pre-wrap m-0">
                    {lead.notes}
                  </p>
                </Card>
              </div>
            )}

            {/* CRM-CUSTOM-FIELDS-TAGS — editable tags + custom fields. */}
            <div>
              <h2 className="section-title">CRM</h2>
              <Card padding="default">
                <CrmAnnotationsPanel
                  subjectType="contact"
                  subjectId={lead.contactId}
                  canManage={canManageCrm}
                />
              </Card>
            </div>
          </div>

          <aside className="flex flex-col gap-3">
            {!lead.endedAt && (
              <CallDebrief contactRoleId={lead.roleId} leadName={lead.fullName} leadStatus={lead.status} />
            )}
            <LeadStatusControl
              contactRoleId={lead.roleId}
              currentStatus={lead.status}
            />
            <LeadNurturePanel
              contactRoleId={lead.roleId}
              leadName={lead.fullName}
              enrollments={nurtureEnrollments}
              sequences={nurtureSequences.map((s) => ({ id: s.id, name: s.name, isActive: s.isActive }))}
              optedOutAt={optOut?.optedOutAt ?? null}
              optOutSource={optOut?.source ?? null}
            />
            <div className="rounded-md border border-line-soft bg-surface p-4 flex flex-col gap-2">
              <span className="text-label">Lead lineage</span>
              <div className="text-xs text-ink-secondary leading-relaxed">
                Started {formatDate(lead.startedAt, "long")}
                {lead.endedAt && (
                  <>
                    <br />Ended {formatDate(lead.endedAt, "long")}
                  </>
                )}
              </div>
              {contact?.linkedOwnerId && (
                <HandoffBadge tone="ok">Linked to Owner record</HandoffBadge>
              )}
              {contact?.linkedGuestId && (
                <HandoffBadge tone="info">Linked to Guest record</HandoffBadge>
              )}
            </div>
          </aside>
        </div>
      ),
    },
    {
      value: "activity",
      label: "Activity",
      badge: crmActivity.length > 0 ? `${crmActivity.length}` : undefined,
      content: (
        <div>
          <div className="flex items-center justify-between mb-2.5">
            <div className="label">CRM</div>
            <LogActivityComposer
              subjectType="contact"
              subjectId={lead.contactId}
              canManage={canManageCrm}
            />
          </div>
          <Card padding="default">
            <RecordTimeline
              activities={crmActivity}
              emptyLabel="No CRM activity yet — log a note, call, or email to start the timeline."
            />
          </Card>
        </div>
      ),
    },
    {
      value: "interactions",
      label: "Interactions",
      badge: `${interactions.length}`,
      content: <InteractionTimeline items={interactions} />,
    },
    {
      value: "ai-drafts",
      label: "AI drafts",
      badge: pendingDrafts.length > 0 ? `${pendingDrafts.length}` : undefined,
      content: <AIDraftReviewList drafts={pendingDrafts} />,
    },
    {
      value: "documents",
      label: "Documents",
      badge: leadDocuments.length > 0 ? `${leadDocuments.length}` : undefined,
      content: (
        <LeadDocumentsTab
          contactId={lead.contactId}
          documents={leadDocuments.map((d) => ({
            id: d.id,
            title: d.title,
            documentType: d.documentType,
            fileName: d.fileName,
            sizeBytes: d.sizeBytes,
            visibility: d.visibility,
            status: d.status,
            createdAt: d.createdAt,
            hasFile: d.hasFile,
          }))}
        />
      ),
    },
    {
      value: "reservations",
      label: "Reservation & contract",
      badge:
        salesSnapshot.reservations.length + salesSnapshot.contractGroups.length > 0
          ? `${salesSnapshot.reservations.length + salesSnapshot.contractGroups.length}`
          : undefined,
      content: (
        <LeadReservationContractTab
          leadStatus={lead.status}
          reservations={salesSnapshot.reservations}
          contractGroups={salesSnapshot.contractGroups}
        />
      ),
    },
  ];

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/sales">Sales</Link> /{" "}
            <span>{lead.fullName}</span>
          </div>
          <div className="label mt-1.5">Lead · {humanize(lead.status)}</div>
          <h1>{lead.fullName}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            {lead.projectName
              ? `${lead.projectName}${lead.unitTypeName ? ` · ${lead.unitTypeName}` : ""}${lead.agentDisplayName ? ` · referred by ${lead.agentDisplayName}` : ""}`
              : "Unscoped lead — no project association yet."}
          </p>
        </div>
        <div className="actions">
          <Link href="/development-os/sales" className="btn btn-secondary btn-sm">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Pipeline
          </Link>
        </div>
      </div>

      <ProjectDetailTabs tabs={tabs} defaultValue="overview" />
    </DevelopmentShell>
  );
}

function Stat({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-md border border-line-soft bg-surface px-4 py-3 flex flex-col gap-0.5">
      <span className="text-label inline-flex items-center gap-1.5">
        {icon}
        {label}
      </span>
      <span className="text-sm text-ink font-mono tabular-nums truncate">
        {value}
      </span>
    </div>
  );
}

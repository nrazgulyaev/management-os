import { taskHours } from "@/components/field/villa-visit";
import { CleanerPicker } from "@/components/operations/cleaning/buttons";
import { ReportPanel } from "@/components/operations/cleaning/report-panel";
import { stayDay, stayMoment } from "@/lib/stay-dates";
import { loadCleaningReports } from "@/features/operations/cleaning-report";
import { humanize } from "@/lib/display";
import { notFound } from "next/navigation";
import Link from "next/link";
import { StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { prioritySaid, taskSaid } from "@/features/operations/ops-words";
import { ChecklistRunner } from "@/components/operations/checklist-runner";
import { TaskActionBar } from "@/components/operations/task-actions";
import { ChecklistFromTemplateForm } from "@/components/operations/checklist-from-template-form";
import { AttachmentUploader } from "@/components/attachments/attachment-uploader";
import { AttachmentGallery } from "@/components/attachments/attachment-gallery";
import { MaterialUsageForm } from "@/components/field/material-usage-form";
import { BridgeForTaskButton } from "@/components/finance/material-bridge-actions";
import {
  getOperationTaskById,
  getTaskChecklist,
  listChecklistTemplates,
} from "@/features/operations/services";
import { listTaskAttachments } from "@/features/attachments/services";
import { mapPoolAll } from "@/lib/db/map-pool";
import {
  listInventoryItems,
  listInventoryLocations,
  listTaskMaterialUsage,
} from "@/features/inventory/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listAppUsers } from "@/features/auth/users-service";
import { TaskAssignControl } from "@/components/operations/task-assign-control";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { requireOrgId } from "@/features/auth/require-org";
import { listSharablePhotos } from "@/features/operations/owner-photos";
import { createSignedDownloadUrl } from "@/features/attachments/storage";
import { OwnerPhotoShare } from "@/components/operations/owner-photo-share";
import { safeQuery } from "@/lib/development/safe-query";

export const dynamic = "force-dynamic";
export const metadata = { title: "Operations · Task" };

export default async function OperationTaskDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const task = await getOperationTaskById(id);
  if (!task) notFound();
  const ctx = await getCurrentUserContext();
  const canApprove = hasPermission(ctx, "operations.approve");
  const canCancel = hasPermission(ctx, "operations.write");
  const canManage = hasPermission(ctx, "operations.write");

  const canUpload = hasPermission(ctx, "attachments.write");
  const canLogMaterial = hasPermission(ctx, "inventory.write");
  const canBridge = hasPermission(ctx, "finance.bridge_material_usage");

  const [checklist, templates, attachments, materialUsage, items, locations, staff] =
    await mapPoolAll([
      () => getTaskChecklist(id),
      () => listChecklistTemplates(),
      () => listTaskAttachments(id),
      () => listTaskMaterialUsage(id),
      () => (canLogMaterial ? listInventoryItems({ status: "active" }) : Promise.resolve([])),
      () => (canLogMaterial ? listInventoryLocations() : Promise.resolve([])),
      () => (canManage ? listAppUsers() : Promise.resolve([])),
    ] as const, 4);

  const report =
    task.category === "housekeeping" ? await safeQuery("task.cleaning-report", requireOrgId().then(async (org) => (await loadCleaningReports(org, [id], { links: true }))[id] ?? null), null) : null;
  const hours = taskHours(task);
  const sharable = canApprove ? await safeQuery("task.owner-photos", listSharablePhotos(await requireOrgId(), id), null) : null;
  const ownerPhotos =
    sharable &&
    (await mapPoolAll(
      sharable.map((p) => async () => ({ id: p.id, name: p.name, shared: p.shared, url: (await createSignedDownloadUrl(p.path))?.url ?? null })),
      4,
    ));

  const state = taskSaid(task.status);
  const day = task.scheduledFor ? stayDay(task.scheduledFor) : null;

  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: "/dashboard/operations/tasks", label: "Tasks" }}
        title={task.title}
        lead={[task.villaCode, humanize(task.category), task.taskCode].filter(Boolean).join(", ")}
        actions={canManage && <TaskActionBar taskId={task.id} status={task.status} canApprove={canApprove} canCancel={canCancel} />}
      />
      {report && (
        <ReportPanel
          report={report}
          villa={task.villaCode}
          planned={[day, hours ? `${hours.start} to ${hours.end}` : null, task.priority === "urgent" ? "Urgent" : null].filter(Boolean).join(", ") || null}
          cleaner={
            hasPermission(ctx, "operations.assign") && task.villaId && ["open", "scheduled", "blocked"].includes(task.status) ? (
              <CleanerPicker taskId={task.id} villa={task.villaCode ?? "this villa"} current={task.assignedTo} label={task.assignedToName ?? "Choose a cleaner"} />
            ) : (
              (task.assignedToName ?? "Nobody yet")
            )
          }
        />
      )}
      <div className="case-cols">
        <main className="case-stack">
          {task.description && (
            <WorkCard title="What to do">
              <p className="case-text">{task.description}</p>
            </WorkCard>
          )}
          <WorkCard title="Steps" note={checklist ? undefined : "The worker ticks them off on the phone."}>
            {checklist ? (
              <ChecklistRunner checklist={checklist} canApprove={canApprove} variant="internal" />
            ) : canManage ? (
              <ChecklistFromTemplateForm taskId={task.id} templates={templates.map((t) => ({ id: t.id, label: `${t.name}, ${t.itemCount} steps` }))} />
            ) : (
              <p className="case-none">This task has no steps.</p>
            )}
          </WorkCard>
          <WorkCard title="Photos and files" count={attachments.length || undefined} aside={canUpload && <AttachmentUploader target="task" targetId={task.id} />}>
            <AttachmentGallery attachments={attachments} emptyLabel="No photos yet. A photo of the finished work saves a trip to check it." />
          </WorkCard>
          {ownerPhotos && ownerPhotos.length > 0 && (
            <WorkCard title="Photos for the owner">
              <OwnerPhotoShare taskId={task.id} photos={ownerPhotos} />
            </WorkCard>
          )}
          {canLogMaterial && (
            <WorkCard title="Materials" count={materialUsage.length || undefined} aside={canBridge && materialUsage.some((u) => u.waitsForCosts) && <BridgeForTaskButton taskId={task.id} />}>
              {materialUsage.length === 0 ? (
                <p className="case-none">Nothing was taken from stock for this task.</p>
              ) : (
                <ul className="money-lines">
                  {materialUsage.map((u) => (
                    <li key={u.id}>
                      <div>
                        <b>{u.itemName}</b>
                        <small>{[u.locationName, u.createdByName, u.notes].filter(Boolean).join(", ")}</small>
                      </div>
                      <span>
                        {u.quantity} {u.itemUnit}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="set-go">
                <MaterialUsageForm
                  taskId={task.id}
                  items={items.map((i) => ({ id: i.id, label: `${i.name}${i.sku ? ` · ${i.sku}` : ""}` }))}
                  locations={locations.map((l) => ({ id: l.id, label: l.name }))}
                />
              </div>
            </WorkCard>
          )}
          {task.internalNotes && (
            <WorkCard title="Notes of the team">
              <p className="case-text">{task.internalNotes}</p>
            </WorkCard>
          )}
        </main>
        <aside className="case-side">
          <section>
            <h2>State</h2>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            {task.startedAt && <p>Started {stayMoment(task.startedAt)}</p>}
          </section>
          {!report && (
            <section>
              <h2>Who does it</h2>
              {canManage ? (
                <TaskAssignControl taskId={task.id} currentAssignedTo={task.assignedTo} currentName={task.assignedToName} staff={staff.map((u) => ({ id: u.id, name: u.fullName }))} />
              ) : (
                <b>{task.assignedToName ?? "Nobody yet"}</b>
              )}
            </section>
          )}
          <section>
            <h2>When</h2>
            <b>{day ?? "No day yet"}</b>
            <p>{[hours && `${hours.start} to ${hours.end}`, task.estimatedMinutes && `about ${task.estimatedMinutes} minutes`, prioritySaid(task.priority)].filter(Boolean).join(", ")}</p>
          </section>
          <section>
            <h2>Something is broken?</h2>
            <div className="ways">
              <Link href={`/dashboard/operations/damage-reports/new?taskId=${task.id}${task.villaId ? `&villaId=${task.villaId}` : ""}`}>Write down the damage</Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

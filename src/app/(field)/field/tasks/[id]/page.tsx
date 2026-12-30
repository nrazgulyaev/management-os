import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ChevronLeft, AlertTriangle, Navigation } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { TaskStatusPill } from "@/components/operations/task-status-pill";
import { PriorityPill } from "@/components/operations/priority-pill";
import { ChecklistRunner } from "@/components/operations/checklist-runner";
import { TaskActionBar } from "@/components/operations/task-actions";
import { AttachmentUploader } from "@/components/attachments/attachment-uploader";
import { AttachmentGallery } from "@/components/attachments/attachment-gallery";
import { MaterialUsageForm } from "@/components/field/material-usage-form";
import { FieldCaptureBlock } from "@/components/field/field-capture-block";
import {
  getOperationTaskById,
  getTaskChecklist,
} from "@/features/operations/services";
import { CleanerTask } from "@/components/field/cleaner-task";
import { taskHours, VillaVisit } from "@/components/field/villa-visit";
import { requireOrgId } from "@/features/auth/require-org";
import { fieldPhrase, fieldWords } from "@/features/field/i18n";
import { readFieldLang } from "@/features/field/lang";
import { baliClock } from "@/features/stay-times/stay-times-pure";
import { loadCleaningReports } from "@/features/operations/cleaning-report";
import { loadCleaningPlan } from "@/features/operations/cleaning-plan";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate } from "@/lib/stay-dates";
import { listTaskAttachments } from "@/features/attachments/services";
import {
  listInventoryItems,
  listInventoryLocations,
  listTaskMaterialUsage,
} from "@/features/inventory/services";
import { isFieldOnly } from "@/features/auth/permission-matrix";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { getDb } from "@/lib/db/client";
import { mapPoolAll } from "@/lib/db/map-pool";
import { villas } from "@/lib/db/schema/projects";
import { googleDirectionsUrl } from "@/features/villas/geo";
import { notFoundUnlessUuid } from "@/lib/route-params";

/** Stage 11.B.1 — minimal villa coordinates lookup for the field
 *  PWA's GeoCheckIn anchor. Returns null when the villa has no
 *  coordinates configured (FieldCaptureBlock falls back gracefully). */
async function getVillaAnchor(
  villaId: string | null,
): Promise<{ lat: number; lng: number } | null> {
  if (!villaId) return null;
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({ coordinates: villas.coordinates })
    .from(villas)
    .where(eq(villas.id, villaId))
    .limit(1);
  const c = row?.coordinates as
    | { lat?: unknown; lng?: unknown }
    | null
    | undefined;
  if (!c || typeof c.lat !== "number" || typeof c.lng !== "number") {
    return null;
  }
  return { lat: c.lat, lng: c.lng };
}

export const metadata = { title: "Task — Field" };
export const dynamic = "force-dynamic";

export default async function FieldTaskDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const task = await getOperationTaskById(id);
  if (!task) notFound();

  const ctx = await getCurrentUserContext();

  // ENTITY-SCOPE (field): getOperationTaskById scopes by org only, so any
  // org member could otherwise open another worker's task (internalNotes,
  // checklist, photos) by guessing the id. In the field path a worker may
  // only read a task assigned to THEM; supervisors / managers with
  // operations.assign may read any task to triage. Demo/no-DB mode (no
  // app_user, no real ids) stays open so the walkthrough still renders.
  if (ctx.mode !== "demo" && task.source === "db") {
    const me = await getCurrentAppUser();
    const isSupervisor = hasPermission(ctx, "operations.assign");
    const isAssignee = !!me && task.assignedTo === me.id;
    if (!isSupervisor && !isAssignee) notFound();
  }

  const canApprove = hasPermission(ctx, "operations.approve");
  const canManage = hasPermission(ctx, "operations.write");
  const canUpload = hasPermission(ctx, "attachments.write");
  const canLogMaterial = hasPermission(ctx, "inventory.write");

  const viewerId = (await getCurrentAppUser())?.id;
  const lang = await readFieldLang();
  const t = fieldWords(lang);

  const [checklist, attachments, materialUsage, items, locations, villaAnchor] =
    await mapPoolAll([
      () => getTaskChecklist(id),
      () => listTaskAttachments(id),
      () => listTaskMaterialUsage(id),
      () => (canLogMaterial ? listInventoryItems({ status: "active" }) : Promise.resolve([])),
      () => (canLogMaterial ? listInventoryLocations() : Promise.resolve([])),
      () => getVillaAnchor(task.villaId),
    ] as const, 4);

  if (task.category === "housekeeping" || isFieldOnly(ctx)) {
    const [report, hero, plan] = await Promise.all([
      requireOrgId().then(async (org) => (await loadCleaningReports(org, [id], { links: true }))[id]).catch(() => undefined),
      task.villaId ? getVillaHeroUrls([task.villaId]).catch((): Record<string, string> => ({})) : ({} as Record<string, string>),
      task.villaId ? requireOrgId().then((org) => loadCleaningPlan(org, task.scheduledFor && task.scheduledFor > baliDate() ? task.scheduledFor : undefined)).catch(() => null) : null,
    ]);
    const villa = plan?.villas.find((v) => v.villaId === task.villaId);
    const photo = task.villaId ? hero[task.villaId] : undefined;
    const hours = taskHours(task);
    const photosOf = (itemId: string) => (report?.photos ?? []).filter((p) => p.itemId === itemId);
    const advice = (itemId: string) => {
      const last = photosOf(itemId).at(-1);
      if (!last || !last.verdict || last.verdict === "ok") return null;
      return last.verdict === "unclear" ? t.unclearPhoto : lang === "id" ? last.findingId : last.finding;
    };
    const waiting = !["in_progress", "needs_review", "completed", "approved"].includes(task.status);
    return (
      <div className="fl-task">
        <Link href="/field" className="fl-back">
          <ChevronLeft aria-hidden />
          {t.today}
        </Link>
        <header className="fl-lead" data-slim={waiting ? undefined : ""} style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          {task.priority === "urgent" && (
            <div className="tag">
              <em>{t.urgent}</em>
            </div>
          )}
          <h1>{task.villaCode ?? fieldPhrase(lang, task.title)}</h1>
          {(task.villaCode || task.projectName) && <p>{task.villaCode ? fieldPhrase(lang, task.title) : task.projectName}</p>}
          {hours && <p className="hours">{`${hours.start} – ${hours.end}`}</p>}
          {villa && waiting && <VillaVisit villa={villa} lang={lang} />}
        </header>
        {villa?.step.kind === "guest_inside" && waiting && <p className="fl-warn">{t.guestIn}</p>}
        {task.description && (
          <p className="fl-note">
            <b>{t.note}</b>
            {task.description}
          </p>
        )}
        {task.coordinates && waiting && (
          <a href={googleDirectionsUrl(task.coordinates)} target="_blank" rel="noopener noreferrer" className="fl-way">
            <Navigation aria-hidden /> {t.directions}
          </a>
        )}
        {canManage && (
          <CleanerTask
            lang={lang}
            taskId={task.id}
            viewerId={viewerId}
            status={task.status}
            checklistId={checklist?.id ?? null}
            items={(checklist?.items ?? []).map((i) => ({
              id: i.id,
              section: i.section,
              label: i.label,
              status: i.status,
              required: i.isRequired,
              photo: i.photoRequired,
              notes: i.notes,
              photos: photosOf(i.id).flatMap((p) => (p.url ? [p.url] : [])),
              advice: advice(i.id),
            }))}
            // Only cleaners say that they took the work and are on the way; others just start.
            step={task.category !== "housekeeping" || report?.onWayAt ? "on_way" : report?.acceptedAt ? "accepted" : "new"}
            notes={(report?.notes ?? []).filter((n) => n.kind === "note").map((n) => ({ id: n.id, body: n.body, at: baliClock(n.at.toISOString()) }))}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <Link
        href="/field"
        className="inline-flex items-center gap-1 min-h-[44px] text-[14px] text-ink-tertiary hover:text-ink"
      >
        <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
        Today
      </Link>

      <div>
        <div className="flex items-center gap-2 flex-wrap">
          <PriorityPill priority={task.priority} />
          <TaskStatusPill status={task.status} />
          {task.scheduledFor && <Badge tone="outline">{task.scheduledFor}</Badge>}
        </div>
        <h1 className="portal-title mt-3">
          {task.title}
        </h1>
        <p className="text-sm text-ink-secondary mt-1 capitalize">
          {task.category.replace(/_/g, " ")}
          {task.villaCode ? ` · ${task.villaCode}` : ""}
        </p>
        {task.coordinates && (
          <a href={googleDirectionsUrl(task.coordinates)} target="_blank" rel="noopener noreferrer" className="btn btn-secondary mt-3 min-h-[48px] w-full justify-center">
            <Navigation className="w-4 h-4" strokeWidth={1.75} aria-hidden /> Directions to the villa
          </a>
        )}
      </div>

      {canManage && (
        <TaskActionBar
          taskId={task.id}
          status={task.status}
          canApprove={canApprove}
          canCancel={false}
        />
      )}

      {task.description && (
        <section className="field-card p-4">
          <span className="field-label">Brief</span>
          <p className="text-sm text-ink mt-2 whitespace-pre-line leading-relaxed">
            {task.description}
          </p>
        </section>
      )}

      {checklist ? (
        <ChecklistRunner checklist={checklist} canApprove={canApprove} variant="field" />
      ) : (
        <p className="rounded-md border border-dashed border-line-soft bg-muted/20 p-4 text-sm text-ink-tertiary">
          No checklist attached. A supervisor can add one from the dashboard.
        </p>
      )}

      {/* Stage 11.B.2 — offline-friendly capture surface (PhotoCapture +
          GeoCheckIn over the IndexedDB queue). Coexists with the
          AttachmentUploader below — operators on a stable connection use
          either; field staff offline / on a flaky link use this. */}
      {canUpload && (
        <FieldCaptureBlock
          taskId={task.id}
          viewerId={viewerId}
          villaId={task.villaId}
          villaAnchor={villaAnchor}
          villaLabel={task.villaCode ?? task.projectName ?? "this villa"}
        />
      )}

      <section className="field-card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <span className="field-label">Photo evidence</span>
          {canUpload && (
            <AttachmentUploader target="task" targetId={task.id} variant="field" />
          )}
        </div>
        <AttachmentGallery
          attachments={attachments}
          emptyLabel="No photos yet — upload from this device."
        />
      </section>

      {canLogMaterial && (
        <section className="field-card p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="field-label">Materials used</span>
            <MaterialUsageForm
              taskId={task.id}
              items={items.map((i) => ({
                id: i.id,
                label: `${i.name}${i.sku ? ` · ${i.sku}` : ""}`,
              }))}
              locations={locations.map((l) => ({ id: l.id, label: l.name }))}
            />
          </div>
          {materialUsage.length === 0 ? (
            <p className="text-xs text-ink-tertiary">
              Nothing logged yet. Items consumed here decrement stock.
            </p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {materialUsage.map((u) => (
                <li key={u.id} className="py-2 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm text-ink">{u.itemName}</div>
                    <div className="text-[11px] text-ink-tertiary">
                      {u.locationName ?? "—"} · {u.createdByName ?? "—"}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums text-sm">
                    {u.quantity} {u.itemUnit}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Link
        href={`/field/report?taskId=${task.id}${task.villaId ? `&villaId=${task.villaId}` : ""}`}
        className="field-card px-4 min-h-[56px] flex items-center justify-between text-[15px] text-ink"
      >
        <span className="inline-flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-warning" strokeWidth={1.75} />
          Report damage or issue
        </span>
        <ChevronLeft className="w-4 h-4 rotate-180 text-ink-tertiary" />
      </Link>
    </div>
  );
}

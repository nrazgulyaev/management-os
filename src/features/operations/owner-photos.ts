import "server-only";

import { sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { baliDate } from "@/features/availability/villa-availability";

/**
 * Photos of a finished cleaning that a staff member chose for the owner. Nothing is
 * shown that a person did not pick, and ownership is checked again on every view.
 */

/** A finished cleaning of a villa: only its images can be given to an owner. */
const FINISHED_CLEANING = sql`t.category = 'housekeeping' and t.status in ('completed', 'approved') and t.villa_id is not null`;
const IMAGE = sql`a.upload_status = 'uploaded' and a.storage_path is not null and a.mime_type like 'image/%'`;
/** A photo hangs on its task or on one of the task's checklist items. */
const WITH_TASK = sql`task_attachments a
  left join task_checklist_items i on i.id = a.checklist_item_id
  left join task_checklists c on c.id = i.checklist_id
  join operation_tasks t on t.id = coalesce(a.task_id, c.task_id)`;

export interface SharablePhoto {
  id: string;
  path: string;
  name: string;
  shared: boolean;
}

/** Null when the task is not a finished cleaning of this company. */
export async function listSharablePhotos(organizationId: string, taskId: string): Promise<SharablePhoto[] | null> {
  const db = requireDb();
  const [task] = rowsOf(await db.execute(sql`select 1 from operation_tasks t where t.id = ${taskId} and t.organization_id = ${organizationId} and ${FINISHED_CLEANING}`));
  if (!task) return null;
  return rowsOf<SharablePhoto>(
    await db.execute(sql`
      select a.id, a.storage_path as path, coalesce(a.file_name, 'Photo') as name, a.owner_shared_at is not null as shared
        from ${WITH_TASK}
       where t.id = ${taskId} and t.organization_id = ${organizationId} and ${IMAGE}
       order by a.created_at`),
  );
}

/** Share or take back. Returns how many photos changed. */
export async function setPhotosShared(organizationId: string, taskId: string, ids: string[], shared: boolean, userId: string | null): Promise<number> {
  const photos = await listSharablePhotos(organizationId, taskId);
  // Taking back works even after the task was reopened.
  if (!photos && shared) return 0;
  if (ids.length === 0) return 0;
  const rows = rowsOf(
    await requireDb().execute(sql`
      update task_attachments set owner_shared_at = ${shared ? sql`now()` : sql`null`}, owner_shared_by = ${shared ? userId : null}
       where id in (
         select a.id from ${WITH_TASK}
          where t.id = ${taskId} and t.organization_id = ${organizationId}
            and a.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})
            ${shared ? sql`and ${FINISHED_CLEANING} and ${IMAGE}` : sql``})
         and (owner_shared_at is null) = ${shared}
      returning id`),
  );
  return rows.length;
}

/** Shared, still a finished cleaning, and of a villa this owner holds today and held then. */
function visibleTo(ownerId: string) {
  const today = baliDate();
  return sql`${WITH_TASK}
    join villas v on v.id = t.villa_id
    join projects p on p.id = v.project_id
    join owners o on o.id = ${ownerId}::uuid and (o.organization_id is null or o.organization_id = p.organization_id)
   where a.owner_shared_at is not null and ${IMAGE} and ${FINISHED_CLEANING}
     and (t.organization_id is null or t.organization_id = p.organization_id)
     and exists (
       select 1 from ownership_shares s
        where s.owner_id = o.id and s.villa_id = v.id and s.status = 'active'
          and s.starts_on <= ${today}::date and (s.ends_on is null or s.ends_on >= ${today}::date)
          and s.starts_on <= (coalesce(t.completed_at, a.created_at) at time zone 'Asia/Makassar')::date)`;
}

export async function listOwnerCleaningPhotos(ownerId: string, villaId: string): Promise<Array<{ date: string; ids: string[] }>> {
  const rows = rowsOf<{ id: string; date: string }>(
    await requireDb().execute(sql`
      select a.id, to_char(coalesce(t.completed_at, a.created_at) at time zone 'Asia/Makassar', 'YYYY-MM-DD') as date
        from ${visibleTo(ownerId)} and v.id = ${villaId}::uuid
       order by 2 desc, a.created_at limit 60`),
  );
  const days = new Map<string, string[]>();
  for (const r of rows) days.set(r.date, [...(days.get(r.date) ?? []), r.id]);
  return [...days].map(([date, ids]) => ({ date, ids }));
}

/** The storage path, only if this owner may see this photo right now. */
export async function ownerCleaningPhotoPath(ownerId: string, attachmentId: string): Promise<string | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attachmentId)) return null;
  const [r] = rowsOf<{ path: string }>(await requireDb().execute(sql`select a.storage_path as path from ${visibleTo(ownerId)} and a.id = ${attachmentId}::uuid`));
  return r?.path ?? null;
}

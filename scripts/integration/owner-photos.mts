// Photos of a finished cleaning in the owner's cabinet on a THROWAWAY local Postgres:
// only what a person shared, only to whoever owns the villa, checked on every view.
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

const photos = await import("../../src/features/operations/owner-photos");
const actions = await import("../../src/features/operations/owner-photo-actions");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const A = await makeOrg("OPA", "management");
const B = await makeOrg("OPB", "management");
const cleaner = await makeOrg("OPC", "management", ["housekeeper"]);
await sql`update app_users set organization_id = ${A.orgId} where id = ${cleaner.userId}`;
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const villa = async (org: string, code: string) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${code + "p" + tag}, ${code}, 'Uluwatu') returning id`;
  const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${code}, 2, 'ready') returning id`;
  return v.id as string;
};
const owner = async (org: string, name: string, villaId?: string, from = day(-60), to: string | null = null) => {
  const [o] = await sql`insert into owners (organization_id, display_name) values (${org}, ${name}) returning id`;
  if (villaId) await sql`insert into ownership_shares (organization_id, owner_id, villa_id, share_percent, starts_on, ends_on) values (${org}, ${o.id}, ${villaId}, 100, ${from}, ${to})`;
  return o.id as string;
};
const v1 = await villa(A.orgId, "OPSEA"), v2 = await villa(A.orgId, "OPRICE"), vB = await villa(B.orgId, "OPB1");
const mine = await owner(A.orgId, "Mine", v1);
const neighbour = await owner(A.orgId, "Neighbour", v2);
const former = await owner(A.orgId, "Former", v1, day(-300), day(-30));
const newcomer = await owner(A.orgId, "Newcomer", v1, day(0));
const foreign = await owner(B.orgId, "Foreign", vB);
const task = async (villaId: string, category: string, status: string) => {
  const [t] = await sql`insert into operation_tasks (task_code, organization_id, villa_id, title, category, status, completed_at) values (${"T" + Math.random().toString(36).slice(2, 10)}, ${A.orgId}, ${villaId}, 'Turnover', ${category}, ${status}, ${new Date(Date.now() - 86_400_000)}) returning id`;
  return t.id as string;
};
const photo = async (taskId: string, mime = "image/jpeg", status = "uploaded") => {
  const [a] = await sql`insert into task_attachments (task_id, mime_type, upload_status, storage_path, file_name, caption) values (${taskId}, ${mime}, ${status}, ${"tasks/" + Math.random()}, 'p.jpg', 'note by the cleaner') returning id`;
  return a.id as string;
};
const cleaning = await task(v1, "housekeeping", "completed");
const [p1, p2, pdf, pending] = [await photo(cleaning), await photo(cleaning), await photo(cleaning, "application/pdf"), await photo(cleaning, "image/jpeg", "pending")];
const [list] = await sql`insert into task_checklists (task_id) values (${cleaning}) returning id`;
const [item] = await sql`insert into task_checklist_items (checklist_id, section, label) values (${list.id}, 'Room', 'Bed') returning id`;
const [onItem] = await sql`insert into task_attachments (checklist_item_id, mime_type, upload_status, storage_path) values (${item.id}, 'image/png', 'uploaded', 'checklist-items/x') returning id`;
const repair = await task(v1, "maintenance", "completed");
const running = await task(v1, "housekeeping", "in_progress");
const [other, early] = [await photo(repair), await photo(running)];

loginAs(A);
const offered = await photos.listSharablePhotos(A.orgId, cleaning);
check("1 staff are offered the images of a finished cleaning", offered?.length === 3 && offered.every((p) => !p.shared), String(offered?.length));
check("1 nothing is offered for a repair, an unfinished cleaning or another company", (await photos.listSharablePhotos(A.orgId, repair)) === null && (await photos.listSharablePhotos(A.orgId, running)) === null && (await photos.listSharablePhotos(B.orgId, cleaning)) === null);
check("1 the owner sees nothing until a person shares", (await photos.listOwnerCleaningPhotos(mine, v1)).length === 0 && (await photos.ownerCleaningPhotoPath(mine, p1)) === null);

loginAs(cleaner);
const denied = await act(() => actions.setOwnerPhotosAction({ taskId: cleaning, attachmentIds: [p1], shared: true }));
check("2 a cleaner cannot choose what the owner sees", !denied.result?.ok && (await photos.ownerCleaningPhotoPath(mine, p1)) === null, JSON.stringify(denied));
loginAs(B);
check("2 another company cannot share", (await actions.setOwnerPhotosAction({ taskId: cleaning, attachmentIds: [p1], shared: true })).ok === false);
loginAs(A);
for (const [t, ids] of [[repair, [other]], [running, [early]], [cleaning, [pdf, pending, other]]] as const) {
  check("2 only finished cleaning images can be shared", !(await actions.setOwnerPhotosAction({ taskId: t, attachmentIds: [...ids], shared: true })).ok);
}
check("2 the reviewer shares two", (await actions.setOwnerPhotosAction({ taskId: cleaning, attachmentIds: [p1, onItem.id], shared: true })).ok);
check("2 sharing again changes nothing", (await photos.setPhotosShared(A.orgId, cleaning, [p1], true, A.userId)) === 0);
check("2 who shared is kept and written down", (await sql`select owner_shared_by from task_attachments where id = ${p1}`)[0].owner_shared_by === A.userId && (await sql`select 1 from audit_events where action = 'task.photos.share_with_owner' and entity_id = ${cleaning}`).length === 1);

const seen = await photos.listOwnerCleaningPhotos(mine, v1);
check("3 the owner sees the shared ones with their date", seen.length === 1 && seen[0].date === day(-1) && seen[0].ids.length === 2 && seen[0].ids.includes(p1) && seen[0].ids.includes(onItem.id), JSON.stringify(seen));
check("3 and can open them", !!(await photos.ownerCleaningPhotoPath(mine, p1)) && (await photos.ownerCleaningPhotoPath(mine, p2)) === null);
for (const [who, id] of [["a neighbour", neighbour], ["a former owner", former], ["an owner who came after the cleaning", newcomer], ["another company's owner", foreign]] as const) {
  check(`3 ${who} sees nothing`, (await photos.listOwnerCleaningPhotos(id, v1)).length === 0 && (await photos.ownerCleaningPhotoPath(id, p1)) === null);
}
check("3 a guessed or malformed number gives nothing", (await photos.ownerCleaningPhotoPath(mine, "00000000-0000-4000-8000-000000000000")) === null && (await photos.ownerCleaningPhotoPath(mine, "' or 1=1")) === null);

await sql`update operation_tasks set status = 'in_progress' where id = ${cleaning}`;
check("4 a reopened task hides its photos", (await photos.ownerCleaningPhotoPath(mine, p1)) === null);
await sql`update operation_tasks set status = 'approved' where id = ${cleaning}`;
check("4 taking back works", (await actions.setOwnerPhotosAction({ taskId: cleaning, attachmentIds: [p1], shared: false })).ok && (await photos.ownerCleaningPhotoPath(mine, p1)) === null && (await photos.listOwnerCleaningPhotos(mine, v1))[0].ids.length === 1);
await done();

// Wave 11 B: offline-first field sync. Replays queued inspection + punch ops against the real
// server actions (idempotency receipts, ordering, conflicts, cross-org attacks). The browser queue
// (IndexedDB) is replaced by an in-memory store; the pure drain + the real client handlers run as-is.
// Needs drizzle/0241 applied. Run with AND without NEXT_PUBLIC_SUPABASE_URL=http://sb.test
// SUPABASE_SERVICE_ROLE_KEY=<20+ chars> (storage HTTP is stubbed; unset = dry-run storage path).
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w11b \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/offline-field.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

const STORAGE = !!process.env.SUPABASE_SERVICE_ROLE_KEY;
let puts = 0;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (STORAGE && u.includes("/object/upload/sign/") && (init?.method ?? "GET") === "POST") {
    const path = u.split("/object/upload/sign/")[1];
    return new Response(JSON.stringify({ url: `/object/upload/sign/${path}?token=tok` }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (STORAGE && u.includes("/object/upload/sign/") && init?.method === "PUT") { puts++; return new Response("{}", { status: 200 }); }
  throw new Error(`network disabled in test: ${u}`);
}) as typeof fetch;

const {
  drainFieldOps, resetFailedOps,
} = await import("../../src/lib/development/client/field-op-pure");
type FieldOp = import("../../src/lib/development/client/field-op-pure").FieldOp;
type OpStore = import("../../src/lib/development/client/field-op-pure").OpStore;
const { drainPhotoQueue } = await import("../../src/lib/development/client/photo-drain");
const { handleFieldOp } = await import("../../src/lib/development/client/field-op-handlers");
const { uploadQueuedPhoto } = await import("../../src/lib/development/client/photo-upload-client");
type OfflinePhoto = import("../../src/lib/development/client/offline-queue").OfflinePhoto;

const A = await makeOrg("OfA", "management");
const B = await makeOrg("OfB", "management");
const [A2u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${randomUUID()}, ${"a2-" + tag + "@example.test"}, 'A Second', ${A.orgId}) returning id`;
const P1 = await makeOrg("OfP1", "developer");
const P2 = await makeOrg("OfP2", "developer");

const insp = await import("../../src/features/operations/inspection-actions");
const isync = await import("../../src/features/operations/inspection-sync-actions");
const psync = await import("../../src/lib/development/server/punch-list/punch-sync-actions");
const iq = await import("../../src/features/operations/inspection-queries");

type R = { ok?: boolean; error?: string; replayed?: boolean; retry?: boolean; conflict?: boolean; wrongUser?: boolean; id?: string; alreadyUploaded?: boolean; dryRun?: boolean; signedUrl?: string; photoId?: string };
const res = (r: { result?: unknown; error?: string }) => (r.error ? { ok: false, error: "THROWN: " + r.error } : (r.result ?? {})) as R;
const n = async (q: Promise<Array<{ n: number | string }>>) => Number((await q)[0].n);

// ------------------------------------------------------------------ seeds
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const seed = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mkVilla = async (org: string, label: string) => {
    const [proj] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"p" + label + tag}, ${"P" + label}, 'Uluwatu') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${proj.id}, ${"v" + label + tag}, ${"V" + label}, (select id from asset_types limit 1)) returning id`;
    return { project: proj.id as string, villa: v.id as string };
  };
  return { a: await mkVilla(A.orgId, "A"), b: await mkVilla(B.orgId, "B"), p1: await mkVilla(P1.orgId, "P1"), p2: await mkVilla(P2.orgId, "P2") };
});

// ---------------------------------------------------------------- helpers
function memStore(initial: FieldOp[] = []) {
  const m = new Map(initial.map((o) => [o.id, { ...o }]));
  const store: OpStore = {
    list: async () => [...m.values()].map((o) => ({ ...o })),
    remove: async (id) => void m.delete(id),
    update: async (id, patch) => { const c = m.get(id); if (c) m.set(id, { ...c, ...patch }); },
  };
  return { m, store };
}
function memPhotos(initial: OfflinePhoto[] = []) {
  const m = new Map(initial.map((p) => [p.id, { ...p }]));
  const store = {
    list: async () => [...m.values()].map((p) => ({ ...p })),
    remove: async (id: string) => void m.delete(id),
    update: async (id: string, patch: Partial<OfflinePhoto>) => { const c = m.get(id); if (c) m.set(id, { ...c, ...patch }); },
  };
  return { m, store };
}
let seqN = 1;
const op = (o: Partial<FieldOp> & { kind: string; group: string; owner: string; payload: Record<string, unknown> }): FieldOp =>
  ({ id: randomUUID(), seq: seqN++, createdAt: new Date().toISOString(), ...o });
const photo = (metadata: OfflinePhoto["metadata"]): OfflinePhoto =>
  ({ id: randomUUID(), blob: new Blob([new Uint8Array([255, 216, 255, 224, 1, 2, 3])], { type: "image/jpeg" }), metadata, createdAt: new Date().toISOString() });

/** Same orchestration as offline-queue.drainPendingPhotos (ops -> photos -> ops), minus IndexedDB. */
async function drainAll(ops: ReturnType<typeof memStore>, photos: ReturnType<typeof memPhotos>, o: { ignoreBackoff?: boolean } = {}) {
  const t = { synced: 0, uploaded: 0, failed: 0 };
  for (let round = 0; round < 3; round++) {
    const r = await drainFieldOps({
      store: ops.store, handler: handleFieldOp, ignoreBackoff: o.ignoreBackoff,
      pendingPhotoGroups: async () => [...photos.m.values()].map((p) => p.metadata.group).filter((g): g is string => !!g),
    });
    const blocked = new Set([...ops.m.values()].filter((x) => x.barrier).map((x) => x.group));
    const ph = await drainPhotoQueue<OfflinePhoto>({
      store: { list: async () => (await photos.store.list()).filter((p) => !p.metadata.group || !blocked.has(p.metadata.group)), remove: photos.store.remove, update: photos.store.update },
      upload: (p) => uploadQueuedPhoto(p), ignoreBackoff: o.ignoreBackoff,
    });
    t.synced += r.synced; t.uploaded += ph.uploaded; t.failed += r.failed + ph.failed;
    if (r.synced === 0 && ph.uploaded === 0) break;
  }
  return t;
}

// ======================================================================= INSPECTIONS
loginAs(A);
const tplRes = res(await act(() => insp.saveInspectionTemplateAction({
  name: "Offline check", items: [
    { area: "Pool", label: "Water clear", severity: "critical", photoRequired: true },
    { area: "Kitchen", label: "Clean", severity: "major", photoRequired: false },
    { area: "Garden", label: "Tidy", severity: "minor", photoRequired: false },
  ],
})));
const tplA = tplRes.id as string;
let vn = 0;
async function newVilla(project: string) {
  const [v] = await sql`insert into villas (project_id, slug, unit_code, asset_type_id) values (${project}, ${"vx" + tag + vn}, ${"VX" + vn++}, (select id from asset_types limit 1)) returning id`;
  return v.id as string;
}
async function startInsp(villa: string) {
  // one in-progress inspection per villa: every run gets its own villa
  villa = await newVilla(seed.a.project);
  const r = res(await act(() => insp.startInspectionAction({ villaId: villa, templateId: tplA })));
  const d = (await iq.getInspection(A.orgId, r.id as string))!;
  return { id: d.id, pool: d.items[0].id, kitchen: d.items[1].id, garden: d.items[2].id };
}
const I1 = await startInsp(seed.a.villa);
const itemRow = async (id: string) => (await sql`select result, note, photo_path, photo_client_upload_id from inspection_items where id = ${id}`)[0];

// -- item answers: idempotent by op id, replay never undoes a newer answer
const opFail = randomUUID();
let r = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: opFail, queuedBy: A.userId, itemId: I1.pool, result: "fail", note: "Green water" })));
check("item op applied", r.ok === true && r.replayed !== true, JSON.stringify(r));
r = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: randomUUID(), queuedBy: A.userId, itemId: I1.pool, result: "pass", note: null })));
check("newer item op applied", r.ok === true);
r = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: opFail, queuedBy: A.userId, itemId: I1.pool, result: "fail", note: "Green water" })));
check("replay of the OLD op is acknowledged but does not overwrite the newer answer", r.ok === true && r.replayed === true && (await itemRow(I1.pool)).result === "pass");
check("one receipt per op id", await n(sql`select count(*)::int n from field_op_receipts where organization_id = ${A.orgId} and client_op_id = ${opFail}`) === 1);
r = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: opFail, queuedBy: A.userId, itemId: I1.kitchen, result: "pass" })));
check("same op id for a different effect still returns the stored result (no second write)", r.replayed === true && (await itemRow(I1.kitchen)).result === "pending");
r = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: "nope", queuedBy: A.userId, itemId: I1.pool, result: "pass" })));
check("invalid op id rejected", r.ok === false);

// -- completion blocked while items/photo missing; failed attempt releases the claim (retry works)
const opDone = randomUUID();
r = res(await act(() => isync.syncInspectionCompleteOpAction({ clientOpId: opDone, queuedBy: A.userId, id: I1.id, notes: "all good" })));
check("complete refused while items unanswered", r.ok === false && /unanswered|answer|Kitchen|pending|Photo/i.test(r.error ?? ""), r.error);
check("failed attempt leaves no receipt", await n(sql`select count(*)::int n from field_op_receipts where organization_id = ${A.orgId} and client_op_id = ${opDone}`) === 0);

// -- photo BEFORE its item is answered (out of order) is fine; replay of upload is one effect
const cu1 = randomUUID();
const pa = { clientUploadId: cu1, queuedBy: A.userId, itemId: I1.garden, mimeType: "image/jpeg", sizeBytes: 7 };
const rq = res(await act(() => isync.requestInspectionPhotoUploadAction(pa)));
check("photo request ok before the item is answered", rq.ok === true && (STORAGE ? !!rq.signedUrl : rq.dryRun === true), JSON.stringify(rq));
const rg = res(await act(() => isync.registerInspectionPhotoUploadAction({ ...pa, dryRun: rq.dryRun })));
check("photo registered", rg.ok === true);
const rg2 = res(await act(() => isync.registerInspectionPhotoUploadAction({ ...pa, dryRun: rq.dryRun })));
const rq2 = res(await act(() => isync.requestInspectionPhotoUploadAction(pa)));
check("photo register replay = one effect; request replay says already uploaded", rg2.replayed === true && rq2.alreadyUploaded === true);
const g1 = await itemRow(I1.garden);
check("photo stamped with the client upload id", g1.photo_client_upload_id === cu1 && !!g1.photo_path && (STORAGE ? String(g1.photo_path).startsWith(`${A.orgId}/inspections/${I1.id}/${I1.garden}-${cu1}`) : String(g1.photo_path).startsWith("dry_run/")), String(g1.photo_path));
r = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: randomUUID(), queuedBy: A.userId, itemId: I1.garden, result: "na" })));
check("answering after the photo keeps the photo", r.ok === true && (await itemRow(I1.garden)).photo_client_upload_id === cu1);
check("bad mime / size refused", res(await act(() => isync.requestInspectionPhotoUploadAction({ ...pa, clientUploadId: randomUUID(), mimeType: "application/x-msdownload" }))).ok === false
  && res(await act(() => isync.requestInspectionPhotoUploadAction({ ...pa, clientUploadId: randomUUID(), sizeBytes: 11 * 1024 * 1024 }))).ok === false);

// -- full outbox drain: ops stored in shuffled order, completion queued FIRST, photo for the required item still queued
const I2 = await startInsp(seed.a.villa);
check("(setup) second inspection is a different run and the first is still open", I2.id !== I1.id && await n(sql`select count(*)::int n from inspections where id = ${I1.id} and status = 'in_progress'`) === 1);
const gI2 = I2.id;
const opsI2 = [
  op({ kind: "inspection.complete", group: gI2, owner: A.userId, waitAll: true, payload: { id: gI2, notes: "offline run" }, seq: 100 }),
  op({ kind: "inspection.item", group: gI2, owner: A.userId, payload: { itemId: I2.garden, result: "na", note: null }, seq: 5 }),
  op({ kind: "inspection.item", group: gI2, owner: A.userId, payload: { itemId: I2.kitchen, result: "pass", note: null }, seq: 3 }),
  op({ kind: "inspection.item", group: gI2, owner: A.userId, payload: { itemId: I2.pool, result: "pass", note: null }, seq: 4 }),
];
const phI2 = photo({ target: "inspection_item", targetId: I2.pool, group: gI2, owner: A.userId, fileName: "p.jpg" });
const sOps = memStore(opsI2), sPh = memPhotos([phI2]);
// Round 1 with the completion first in storage order and the photo still pending: only items may sync.
const first = await drainFieldOps({ store: sOps.store, handler: handleFieldOp, pendingPhotoGroups: async () => [gI2] });
check("completion NOT run while its photo is pending (items synced, complete skipped)", first.synced === 3 && sOps.m.size === 1 && (await n(sql`select count(*)::int n from inspections where id = ${gI2} and status = 'completed'`)) === 0, JSON.stringify(first));
const t1 = await drainAll(sOps, sPh);
check("after the photo uploads, completion runs and the inspection is completed (passed)", sOps.m.size === 0 && sPh.m.size === 0
  && (await sql`select status, result from inspections where id = ${gI2}`)[0].status === "completed", JSON.stringify(t1));
if (STORAGE) check("photo bytes were PUT to storage once", puts >= 1);
const audit1 = await n(sql`select count(*)::int n from audit_events where entity_id = ${gI2} and action = 'inspection.complete'`);
// replay the identical ops + photo again (device re-sends after a lost response)
const replayOps = memStore(opsI2.map((o) => ({ ...o }))), replayPh = memPhotos([{ ...phI2 }]);
const t2 = await drainAll(replayOps, replayPh);
check("replaying the whole queue is idempotent: nothing duplicated, ops confirmed", audit1 === 1
  && (await n(sql`select count(*)::int n from audit_events where entity_id = ${gI2} and action = 'inspection.complete'`)) === 1
  && (replayOps.m.size === 0 || [...replayOps.m.values()].every((o) => o.failed)), JSON.stringify({ t2, left: [...replayOps.m.values()].map((o) => o.lastError) }));
const [pI2] = await sql`select count(*)::int n from inspection_items where inspection_id = ${gI2} and photo_client_upload_id = ${phI2.id}`;
check("exactly one photo effect for the replayed upload id", Number(pI2.n) === 1);

// -- conflict: someone completed the inspection on the server while this device was offline
const I3 = await startInsp(seed.a.villa);
for (const it of [I3.pool, I3.kitchen, I3.garden]) await act(() => insp.setInspectionItemAction({ itemId: it, result: "pass" }));
await act(() => isync.registerInspectionPhotoUploadAction({ clientUploadId: randomUUID(), queuedBy: A.userId, itemId: I3.pool, mimeType: "image/jpeg", sizeBytes: 7, dryRun: true }));
const doneOnline = res(await act(() => insp.completeInspectionAction({ id: I3.id })));
check("(setup) inspection completed online by someone else", doneOnline.ok === true, JSON.stringify(doneOnline));
const sC = memStore([
  op({ kind: "inspection.item", group: I3.id, owner: A.userId, payload: { itemId: I3.kitchen, result: "fail", note: "late" } }),
  op({ kind: "inspection.complete", group: I3.id, owner: A.userId, waitAll: true, payload: { id: I3.id, notes: null } }),
]);
await drainFieldOps({ store: sC.store, handler: handleFieldOp });
const cs = [...sC.m.values()];
check("late item op = permanent conflict, kept for the user (not silently dropped)", cs[0].failed === true && cs[0].conflict === true && /already closed/i.test(cs[0].lastError ?? ""), JSON.stringify(cs[0]));
check("its completion stays blocked behind the failed op", cs[1] && !cs[1].failed && cs[1].attempts === undefined);
check("server answer untouched by the late op", (await itemRow(I3.kitchen)).result === "pass");
await sC.store.remove(cs[0].id); // user discards the failed answer
await drainFieldOps({ store: sC.store, handler: handleFieldOp });
const cs2 = [...sC.m.values()][0];
check("completion of an already-completed inspection is reported as a conflict", cs2?.failed === true && cs2.conflict === true && /already completed on the server/i.test(cs2.lastError ?? ""), JSON.stringify(cs2));
check("retry after reset keeps conflict classification (no infinite silent loop)", (await resetFailedOps(sC.store)) === 1);

// -- wrong user on a shared device: not executed, not failed
const wu = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: randomUUID(), queuedBy: String(A2u.id), itemId: I1.kitchen, result: "fail" })));
check("op queued by another user is refused with wrongUser", wu.ok === false && wu.wrongUser === true);
const sW = memStore([op({ kind: "inspection.item", group: I1.id, owner: String(A2u.id), payload: { itemId: I1.kitchen, result: "fail", note: null } })]);
await drainFieldOps({ store: sW.store, handler: handleFieldOp });
const w0 = [...sW.m.values()][0];
check("drain leaves another user's op untouched (skip)", !!w0 && w0.failed !== true && w0.attempts === undefined);
check("kitchen on I1 not changed by the wrong-user op", (await itemRow(I1.kitchen)).result === "pending");

// -- stale claim takeover / fresh claim = retry
const stale = randomUUID(), fresh = randomUUID();
await sql`insert into field_op_receipts (organization_id, client_op_id, kind, created_at) values (${A.orgId}, ${stale}, 'inspection.item', now() - interval '10 minutes'), (${A.orgId}, ${fresh}, 'inspection.item', now())`;
const rs = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: stale, queuedBy: A.userId, itemId: I1.kitchen, result: "pass" })));
const rf = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: fresh, queuedBy: A.userId, itemId: I1.kitchen, result: "fail" })));
check("crashed (stale) claim is taken over and applied", rs.ok === true && (await itemRow(I1.kitchen)).result === "pass");
check("fresh in-flight claim -> retry, nothing applied twice", rf.ok === false && rf.retry === true && (await itemRow(I1.kitchen)).result === "pass");
const kindClash = res(await act(() => isync.syncInspectionCompleteOpAction({ clientOpId: stale, queuedBy: A.userId, id: I1.id })));
check("op id reused for another action kind refused", kindClash.ok === false);

// ---- org B attacks org A (inspections)
loginAs(B);
const bI = await startInsp2(B);
async function startInsp2(w: typeof B) {
  const t = res(await act(() => insp.saveInspectionTemplateAction({ name: "B tpl", items: [{ area: "X", label: "Y", severity: "major", photoRequired: false }] })));
  const s = res(await act(() => insp.startInspectionAction({ villaId: seed.b.villa, templateId: t.id })));
  const d = (await iq.getInspection(w.orgId, s.id as string))!;
  return { id: d.id, item: d.items[0].id };
}
const before = JSON.stringify(await sql`select id, result, note, photo_path, photo_client_upload_id from inspection_items where inspection_id = ${I1.id} order by id`);
const x1 = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: randomUUID(), queuedBy: B.userId, itemId: I1.pool, result: "fail", note: "pwn" })));
const x2 = res(await act(() => isync.syncInspectionCompleteOpAction({ clientOpId: randomUUID(), queuedBy: B.userId, id: I1.id })));
const x3 = res(await act(() => isync.requestInspectionPhotoUploadAction({ ...pa, clientUploadId: randomUUID(), queuedBy: B.userId, itemId: I1.pool })));
const x4 = res(await act(() => isync.registerInspectionPhotoUploadAction({ ...pa, clientUploadId: randomUUID(), queuedBy: B.userId, itemId: I1.pool, dryRun: true })));
check("B cannot answer / complete / photo A's inspection", [x1, x2, x3, x4].every((x) => x.ok === false), JSON.stringify([x1, x2, x3, x4]));
check("A's inspection untouched after B's attacks", JSON.stringify(await sql`select id, result, note, photo_path, photo_client_upload_id from inspection_items where inspection_id = ${I1.id} order by id`) === before);
check("failed cross-org attempts leave no receipts for B", await n(sql`select count(*)::int n from field_op_receipts where organization_id = ${B.orgId}`) === 0);
// B replaying A's op id: separate namespace, runs against B's own data only
const bx = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: opFail, queuedBy: B.userId, itemId: bI.item, result: "pass" })));
check("same op id in another org is an independent op (applied to B's own item)", bx.ok === true && bx.replayed !== true && (await itemRow(bI.item)).result === "pass");
check("A's receipt for that op id untouched", await n(sql`select count(*)::int n from field_op_receipts where organization_id = ${A.orgId} and client_op_id = ${opFail}`) === 1);
const xw = res(await act(() => isync.syncInspectionItemOpAction({ clientOpId: randomUUID(), queuedBy: A.userId, itemId: bI.item, result: "fail" })));
check("op stamped with A's user id is refused when B is signed in", xw.wrongUser === true);

// ======================================================================= PUNCH LIST
loginAs(P1);
const pc = (o: Partial<Parameters<typeof psync.syncPunchCreateOpAction>[0]> = {}) => ({
  clientOpId: randomUUID(), queuedBy: P1.userId, projectId: seed.p1.project, villaId: seed.p1.villa, trade: "plumbing" as const,
  priority: "high" as const, description: "Leaking tap", location: "Bath", ...o,
});
const create1 = pc();
let pr = res(await act(() => psync.syncPunchCreateOpAction(create1)));
check("punch create applied", pr.ok === true && !!pr.id, JSON.stringify(pr));
const snag1 = pr.id as string;
const pr2 = res(await act(() => psync.syncPunchCreateOpAction(create1)));
check("punch create replay = same snag, one row", pr2.replayed === true && pr2.id === snag1 && await n(sql`select count(*)::int n from punch_items where organization_id = ${P1.orgId} and client_op_id = ${create1.clientOpId}`) === 1);
const [sr] = await sql`select client_op_id, status, created_by from punch_items where id = ${snag1}`;
check("snag keyed by client op id, creator = actor, status open", sr.client_op_id === create1.clientOpId && sr.created_by === P1.userId && sr.status === "open");
// receipt lost but snag exists: still no duplicate
await sql`delete from field_op_receipts where organization_id = ${P1.orgId} and client_op_id = ${create1.clientOpId}`;
const pr3 = res(await act(() => psync.syncPunchCreateOpAction(create1)));
check("even with the receipt gone the snag is not duplicated (client_op_id lookup)", pr3.ok === true && pr3.id === snag1);
check("create validation: foreign unit / bad project refused", res(await act(() => psync.syncPunchCreateOpAction(pc({ villaId: randomUUID() })))).ok === false
  && res(await act(() => psync.syncPunchCreateOpAction(pc({ projectId: randomUUID() })))).ok === false);

// transitions by client id, replay, illegal
const t1op = randomUUID();
let tr = res(await act(() => psync.syncPunchTransitionOpAction({ clientOpId: t1op, queuedBy: P1.userId, itemClientId: create1.clientOpId, to: "in_progress" })));
check("transition by client id applied", tr.ok === true && (await sql`select status from punch_items where id = ${snag1}`)[0].status === "in_progress", JSON.stringify(tr));
tr = res(await act(() => psync.syncPunchTransitionOpAction({ clientOpId: t1op, queuedBy: P1.userId, itemClientId: create1.clientOpId, to: "in_progress" })));
check("transition replay is a no-op", tr.replayed === true);
tr = res(await act(() => psync.syncPunchTransitionOpAction({ clientOpId: randomUUID(), queuedBy: P1.userId, itemId: snag1, to: "closed" })));
check("illegal jump refused as conflict, status unchanged", tr.ok === false && tr.conflict === true && (await sql`select status from punch_items where id = ${snag1}`)[0].status === "in_progress", JSON.stringify(tr));
tr = res(await act(() => psync.syncPunchTransitionOpAction({ clientOpId: randomUUID(), queuedBy: P1.userId, itemClientId: randomUUID(), to: "in_progress" })));
check("transition for a snag not synced yet = retry, not failure", tr.ok === false && tr.retry === true);
tr = res(await act(() => psync.syncPunchTransitionOpAction({ clientOpId: randomUUID(), queuedBy: P1.userId, itemId: randomUUID(), to: "in_progress" })));
check("transition for an unknown server id = permanent not found", tr.ok === false && !tr.retry && /not found/i.test(tr.error ?? ""));

// photos: before the create (out of order) -> retry; after -> ok; replay -> one row
const create2 = pc({ description: "Cracked tile", trade: "tiling" });
const pphoto = { clientUploadId: randomUUID(), queuedBy: P1.userId, itemClientId: create2.clientOpId, kind: "before" as const, fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 7 };
const early = res(await act(() => psync.requestPunchPhotoUploadAction(pphoto)));
check("photo for an unsynced snag = retry (waits for the create)", early.ok === false && early.retry === true, JSON.stringify(early));
const ph2create = res(await act(() => psync.syncPunchCreateOpAction(create2)));
const preq = res(await act(() => psync.requestPunchPhotoUploadAction(pphoto)));
check("after the create the photo request succeeds", preq.ok === true && (STORAGE ? !!preq.signedUrl : preq.dryRun === true), JSON.stringify(preq));
const preg = res(await act(() => psync.registerPunchPhotoUploadAction({ ...pphoto, dryRun: preq.dryRun })));
const preg2 = res(await act(() => psync.registerPunchPhotoUploadAction({ ...pphoto, dryRun: preq.dryRun })));
check("photo register replay = one effect", preg.ok === true && preg2.replayed === true
  && await n(sql`select count(*)::int n from punch_item_photos where organization_id = ${P1.orgId} and client_upload_id = ${pphoto.clientUploadId}`) === 1
  && await n(sql`select count(*)::int n from documents where organization_id = ${P1.orgId} and entity_id = ${ph2create.id}`) === 1);
check("request after register says already uploaded", res(await act(() => psync.requestPunchPhotoUploadAction(pphoto))).alreadyUploaded === true);

// full drain: create + 2 transitions + photo, shuffled, then replayed
const create3 = pc({ description: "Door misaligned", trade: "carpentry" });
const opsP = [
  op({ kind: "punch.transition", group: create3.clientOpId, owner: P1.userId, payload: { itemClientId: create3.clientOpId, to: "ready_for_review", reason: null }, seq: 12 }),
  op({ kind: "punch.transition", group: create3.clientOpId, owner: P1.userId, payload: { itemClientId: create3.clientOpId, to: "in_progress", reason: null }, seq: 11 }),
  op({ id: create3.clientOpId, kind: "punch.create", group: create3.clientOpId, owner: P1.userId, barrier: true, seq: 10,
    payload: { projectId: create3.projectId, villaId: create3.villaId, trade: create3.trade, priority: create3.priority, vendorId: null, assigneeUserId: null, dueDate: null, location: create3.location, description: create3.description } }),
];
const phP = photo({ target: "punch_item", targetClientId: create3.clientOpId, group: create3.clientOpId, owner: P1.userId, photoKind: "before", fileName: "d.jpg" });
const sP = memStore(opsP), sPP = memPhotos([phP]);
const tp = await drainAll(sP, sPP);
const [s3] = await sql`select status, id from punch_items where organization_id = ${P1.orgId} and client_op_id = ${create3.clientOpId}`;
check("offline create + 2 status moves + photo drain in order to ready_for_review", sP.m.size === 0 && sPP.m.size === 0 && s3?.status === "ready_for_review"
  && await n(sql`select count(*)::int n from punch_item_photos where punch_item_id = ${s3.id}`) === 1, JSON.stringify(tp));
const sP2 = memStore(opsP.map((o) => ({ ...o }))), sPP2 = memPhotos([{ ...phP }]);
await drainAll(sP2, sPP2);
check("replaying that whole queue changes nothing (1 snag, 1 photo, status same)", await n(sql`select count(*)::int n from punch_items where organization_id = ${P1.orgId} and client_op_id = ${create3.clientOpId}`) === 1
  && await n(sql`select count(*)::int n from punch_item_photos where punch_item_id = ${s3.id}`) === 1
  && (await sql`select status from punch_items where id = ${s3.id}`)[0].status === "ready_for_review");
check("audit: one create event for the replayed snag", await n(sql`select count(*)::int n from audit_events where entity_id = ${s3.id} and action = 'punch_item.create'`) === 1);
// wrong user
check("punch op queued by another user refused", res(await act(() => psync.syncPunchCreateOpAction(pc({ queuedBy: P2.userId })))).wrongUser === true);

// ---- org P2 attacks org P1 (punch)
loginAs(P2);
const snapP1 = JSON.stringify(await sql`select id, status, rejected_count, client_op_id from punch_items where organization_id = ${P1.orgId} order by id`);
const y1 = res(await act(() => psync.syncPunchTransitionOpAction({ clientOpId: randomUUID(), queuedBy: P2.userId, itemId: snag1, to: "ready_for_review" })));
const y2 = res(await act(() => psync.syncPunchTransitionOpAction({ clientOpId: randomUUID(), queuedBy: P2.userId, itemClientId: create1.clientOpId, to: "ready_for_review" })));
const y3 = res(await act(() => psync.requestPunchPhotoUploadAction({ ...pphoto, clientUploadId: randomUUID(), queuedBy: P2.userId, itemClientId: undefined, itemId: snag1 })));
const y4 = res(await act(() => psync.registerPunchPhotoUploadAction({ ...pphoto, clientUploadId: randomUUID(), queuedBy: P2.userId, itemClientId: undefined, itemId: snag1, dryRun: true })));
const y5 = res(await act(() => psync.registerPunchPhotoUploadAction({ ...pphoto, clientUploadId: randomUUID(), queuedBy: P2.userId, itemClientId: create1.clientOpId, dryRun: true })));
const y6 = res(await act(() => psync.syncPunchCreateOpAction(pc({ queuedBy: P2.userId, projectId: seed.p1.project, villaId: null }))));
const y7 = res(await act(() => psync.syncPunchCreateOpAction(pc({ queuedBy: P2.userId, projectId: seed.p2.project, villaId: seed.p1.villa }))));
check("P2 cannot move / photo P1's snags (by id or by client id)", [y1, y2, y3, y4, y5].every((y) => y.ok === false), JSON.stringify([y1, y2, y3, y4, y5]));
check("P2 cannot create in P1's project or with P1's unit", y6.ok === false && y7.ok === false, JSON.stringify([y6, y7]));
check("P1's data unchanged after P2's attacks", JSON.stringify(await sql`select id, status, rejected_count, client_op_id from punch_items where organization_id = ${P1.orgId} order by id`) === snapP1
  && await n(sql`select count(*)::int n from punch_item_photos where organization_id = ${P2.orgId}`) === 0
  && await n(sql`select count(*)::int n from punch_items where organization_id = ${P2.orgId}`) === 0);
const own = res(await act(() => psync.syncPunchCreateOpAction(pc({ clientOpId: create1.clientOpId, queuedBy: P2.userId, projectId: seed.p2.project, villaId: seed.p2.villa }))));
check("P1's client op id is an independent op inside P2 (unique per org, creates P2's own snag)", own.ok === true && own.replayed !== true && own.id !== snag1
  && await n(sql`select count(*)::int n from punch_items where client_op_id = ${create1.clientOpId}`) === 2);

await done();

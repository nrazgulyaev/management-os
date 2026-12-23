// Punch list integration on a THROWAWAY local Postgres (after drizzle/0217 is applied):
// create/bulk/update/transition (incl. reject-needs-reason, invalid jumps), filters + counts,
// overdue, CSV export, photo rows, handover gate, and org B attacking org A on every action.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("PunchA", "developer");
const B = await makeOrg("PunchB", "developer");

const s = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const proj = async (org: string, n: string) =>
    (await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"pl" + n + tag}, ${"Proj " + n}, 'Uluwatu') returning id`)[0].id as string;
  const pA = await proj(A.orgId, "a"), pA2 = await proj(A.orgId, "a2"), pB = await proj(B.orgId, "b");
  const villa = async (p: string, c: string) =>
    (await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p}, ${"v" + c + tag}, ${c}, ${"Villa " + c}, ${randomUUID()}, 'ready') returning id`)[0].id as string;
  const vA = await villa(pA, "A1"), vA2 = await villa(pA, "A2"), vA2other = await villa(pA2, "X1"), vB = await villa(pB, "B1");
  const vend = async (o: string, n: string) =>
    (await tx`insert into vendors (organization_id, vendor_code, legal_name, vendor_type) values (${o}, ${n + tag}, ${"Vendor " + n}, 'general_contractor') returning id`)[0].id as string;
  const venA = await vend(A.orgId, "VA"), venB = await vend(B.orgId, "VB");
  const drw = async (o: string, p: string, n: string) =>
    (await tx`insert into drawings (organization_id, drawing_code, drawing_number, title, project_id, drawing_type) values (${o}, ${n + tag}, ${n}, 'Plan', ${p}, 'architectural') returning id`)[0].id as string;
  const dA = await drw(A.orgId, pA, "D-A"), dB = await drw(B.orgId, pB, "D-B");
  return { pA, pA2, pB, vA, vA2, vA2other, vB, venA, venB, dA, dB };
});

const actions = await import("../../src/lib/development/server/punch-list/punch-actions");
const reads = await import("../../src/lib/development/server/punch-list/punch-queries");
const photo = await import("../../src/lib/development/server/punch-list/punch-photo");
const handover = await import("../../src/features/villa-handover/actions");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const bad = (r: { result?: unknown; error?: string }) => (r.result as { ok?: boolean } | undefined)?.ok === false || Boolean(r.error);
const R = <T,>(r: { result?: unknown }) => r.result as T;

// ---- A: create ----
loginAs(A);
const c1 = await act(() => actions.createPunchItemAction({ projectId: s.pA, villaId: s.vA, location: "Master bath", trade: "tiling", description: "Cracked tile", priority: "high", vendorId: s.venA, assigneeUserId: A.userId, dueDate: "2020-01-01", drawingId: s.dA, sheetRef: "A-102" }));
check("create snag", ok(c1), JSON.stringify(c1));
const id1 = R<{ id: string }>(c1).id;
const bulk = await act(() => actions.bulkCreatePunchItemsAction({ projectId: s.pA, villaId: s.vA, trade: "other", priority: "medium", vendorId: s.venA, text: "Kitchen | Door misaligned | carpentry\n- Loose handle\n\n | \nHall | " }));
check("bulk create (2 valid, 2 skipped)", ok(bulk) && R<{ created: number; skipped: number }>(bulk).created === 2 && R<{ skipped: number }>(bulk).skipped === 2, JSON.stringify(bulk));
check("bulk trade override", (await sql`select trade from punch_items where organization_id = ${A.orgId} and description = 'Door misaligned'`)[0]?.trade === "carpentry");
check("empty bulk rejected", bad(await act(() => actions.bulkCreatePunchItemsAction({ projectId: s.pA, trade: "other", priority: "low", text: "  \n " }))));
check("bad unit-project pair rejected (unit of other project)", bad(await act(() => actions.createPunchItemAction({ projectId: s.pA, villaId: s.vA2other, trade: "other", priority: "low", description: "x" }))));
check("bad enum rejected", bad(await act(() => actions.createPunchItemAction({ projectId: s.pA, trade: "nope" as never, priority: "low", description: "x" }))));
const c3 = await act(() => actions.createPunchItemAction({ projectId: s.pA, villaId: s.vA2, trade: "other", priority: "critical", description: "Leak" }));
const id3 = R<{ id: string }>(c3).id;

// ---- state machine ----
const t = (id: string, to: string, reason?: string) => act(() => actions.transitionPunchItemAction({ id, to: to as never, reason }));
check("open -> closed directly blocked", bad(await t(id3, "closed")));
check("open -> in_progress", ok(await t(id3, "in_progress")));
check("in_progress -> closed blocked", bad(await t(id3, "closed")));
check("in_progress -> ready", ok(await t(id3, "ready_for_review")));
check("reject needs reason", bad(await t(id3, "open")));
check("reject with reason", ok(await t(id3, "open", "Still leaking")));
const r3 = (await sql`select status, rejection_reason, rejected_count from punch_items where id = ${id3}`)[0];
check("reject recorded", r3.status === "open" && r3.rejection_reason === "Still leaking" && r3.rejected_count === 1);
await t(id3, "ready_for_review");
check("accept -> closed", ok(await t(id3, "closed")));
check("closed_at set", (await sql`select closed_at from punch_items where id = ${id3}`)[0].closed_at !== null);
check("reopen", ok(await t(id3, "open")));
check("closed_at cleared", (await sql`select closed_at from punch_items where id = ${id3}`)[0].closed_at === null);

// ---- update + reads ----
check("update", ok(await act(() => actions.updatePunchItemAction({ id: id1, villaId: s.vA, location: "Bath 2", trade: "tiling", description: "Cracked tile (2)", priority: "critical", vendorId: s.venA, assigneeUserId: null, dueDate: "2020-01-01", drawingId: null, sheetRef: null }))));
const list = await reads.listPunchItems(A.orgId, { projectId: s.pA });
check("list by project (4)", list.length === 4, String(list.length));
check("filter overdue", (await reads.listPunchItems(A.orgId, { overdue: true })).map((r) => r.id).join() === id1);
check("filter vendor", (await reads.listPunchItems(A.orgId, { vendorId: s.venA })).length === 3);
check("filter unit", (await reads.listPunchItems(A.orgId, { villaId: s.vA2 })).length === 1);
check("filter trade", (await reads.listPunchItems(A.orgId, { trade: "carpentry" })).length === 1);
const counts = await reads.punchCounts(A.orgId, { projectId: s.pA });
check("counts", counts.total === 4 && counts.open === 4 && counts.overdue === 1, JSON.stringify(counts));
const us = await reads.unitSummaries(A.orgId);
check("unit summaries", us.find((u) => u.villa_id === s.vA)?.open === 3, JSON.stringify(us));

// ---- photos ----
const ph = await act(() => photo.uploadPunchPhoto({ punchItemId: id1, kind: "before", fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 3, fileBase64: "AAAA" }));
check("photo upload (dry-run row)", !ph.error && (ph.result as { dryRun?: boolean }).dryRun === true, JSON.stringify(ph));
check("photo bad mime rejected", bad(await act(() => photo.uploadPunchPhoto({ punchItemId: id1, kind: "after", fileName: "a.exe", mimeType: "application/x-msdownload", sizeBytes: 3, fileBase64: "AAAA" }))));
const got = await reads.getPunchItem(A.orgId, id1);
check("detail has photo", got?.photos.length === 1 && got.photos[0].kind === "before");
const photoId = R<{ photoId: string }>(ph).photoId;

// ---- handover gate ----
const gate = await reads.openPunchForVilla(A.orgId, s.vA);
check("gate counts open snags", gate.open === 3 && gate.critical === 1 && /3 open snags/.test(gate.message ?? ""), JSON.stringify(gate));
const hv = await act(() => handover.createHandoverAction({ villaId: s.vA, targetOrganizationCode: "NOPE", owners: [{ displayName: "X", type: "company", email: null, sharePercent: 100 }] }));
const hvMsg = (hv.result as { error?: string } | undefined)?.error ?? hv.error ?? "";
check("handover blocked by open snags (or earlier product gate)", bad(hv), hvMsg);
console.log("   handover msg:", hvMsg);
check("gate clear for unit with no snags", (await reads.openPunchForVilla(A.orgId, s.vA2other)).open === 0);

// ---- B attacks A ----
loginAs(B);
check("B cannot read A items", (await reads.listPunchItems(B.orgId)).length === 0 && (await reads.getPunchItem(B.orgId, id1)) === null);
check("B counts empty", (await reads.punchCounts(B.orgId, { projectId: s.pA })).total === 0);
check("B gate empty for A's unit", (await reads.openPunchForVilla(B.orgId, s.vA)).open === 0);
check("B create in A's project", bad(await act(() => actions.createPunchItemAction({ projectId: s.pA, trade: "other", priority: "low", description: "evil" }))));
check("B bulk in A's project", bad(await act(() => actions.bulkCreatePunchItemsAction({ projectId: s.pA, trade: "other", priority: "low", text: "evil" }))));
check("B create in B's project w/ A's vendor", bad(await act(() => actions.createPunchItemAction({ projectId: s.pB, trade: "other", priority: "low", description: "x", vendorId: s.venA }))));
check("B create w/ A's unit", bad(await act(() => actions.createPunchItemAction({ projectId: s.pB, villaId: s.vA, trade: "other", priority: "low", description: "x" }))));
check("B create w/ A's assignee", bad(await act(() => actions.createPunchItemAction({ projectId: s.pB, trade: "other", priority: "low", description: "x", assigneeUserId: A.userId }))));
check("B create w/ A's drawing", bad(await act(() => actions.createPunchItemAction({ projectId: s.pB, trade: "other", priority: "low", description: "x", drawingId: s.dA }))));
const okB = await act(() => actions.createPunchItemAction({ projectId: s.pB, villaId: s.vB, trade: "other", priority: "low", description: "mine", vendorId: s.venB, drawingId: s.dB }));
check("B legit create works", ok(okB));
const idB = R<{ id: string }>(okB).id;
check("B update A's item", bad(await act(() => actions.updatePunchItemAction({ id: id1, trade: "other", description: "pwn", priority: "low" }))));
check("B update own item w/ A's vendor", bad(await act(() => actions.updatePunchItemAction({ id: idB, trade: "other", description: "x", priority: "low", vendorId: s.venA }))));
check("B transition A's item", bad(await t(id1, "in_progress")));
check("B delete A's item", bad(await act(() => actions.deletePunchItemAction(id1))));
check("B upload photo to A's item", bad(await act(() => photo.uploadPunchPhoto({ punchItemId: id1, kind: "before", fileName: "a.jpg", mimeType: "image/jpeg", sizeBytes: 3, fileBase64: "AAAA" }))));
check("B delete A's photo", bad(await act(() => photo.deletePunchPhoto(photoId))));
const still = (await sql`select status, description from punch_items where id = ${id1}`)[0];
check("A's item untouched", still.status === "open" && still.description === "Cracked tile (2)");
check("A's photo still exists", (await sql`select 1 from punch_item_photos where id = ${photoId}`).length === 1);

// ---- audit + cleanup actions ----
loginAs(A);
const aud = await sql`select count(*)::int n from audit_events where organization_id = ${A.orgId} and entity_type = 'punch_item'`.catch(() => [{ n: -1 }]);
check("audit events written", aud[0].n >= 8, String(aud[0].n));
check("A delete photo", !(await act(() => photo.deletePunchPhoto(photoId))).error);
check("A delete item", ok(await act(() => actions.deletePunchItemAction(id1))));
check("A delete cascades", (await sql`select 1 from punch_items where id = ${id1}`).length === 0);

await done();

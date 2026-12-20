// Dev OS drawing markup + pin-to-sheet on a THROWAWAY local Postgres (after drizzle/0218 applied).
// Create/resolve/reopen/edit/delete, RFI-from-pin via composeRfi, link validation, carry-forward reads,
// and org B attacking org A for every action + the sheet read.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("MkA", "developer");
const B = await makeOrg("MkB", "developer");

const S = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mk = async (org: string, n: string) => {
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"mk" + n + tag}, ${"Proj " + n}, 'Uluwatu') returning id`;
    const [doc] = await tx`insert into documents (organization_id, title, document_type, entity_type, entity_id) values (${org}, 'Sheet', 'drawing', 'drawing', ${randomUUID()}) returning id`;
    const [d] = await tx`insert into drawings (organization_id, drawing_code, drawing_number, title, project_id, drawing_type) values (${org}, ${"DWG-" + n + tag}, '101', ${'Plan ' + n}, ${p.id}, 'architectural') returning id, drawing_code`;
    const [r1] = await tx`insert into drawing_revisions (organization_id, drawing_id, revision_label, revision_date, document_id, status) values (${org}, ${d.id}, 'A', '2026-01-01', ${doc.id}, 'superseded') returning id`;
    const [r2] = await tx`insert into drawing_revisions (organization_id, drawing_id, revision_label, revision_date, document_id, status) values (${org}, ${d.id}, 'B', '2026-02-01', ${doc.id}, 'draft') returning id`;
    return { p: p.id as string, d: d.id as string, code: d.drawing_code as string, r1: r1.id as string, r2: r2.id as string };
  };
  return { a: await mk(A.orgId, "A"), b: await mk(B.orgId, "B") };
});

const acts = await import("../../src/lib/development/server/drawings/markup-actions");
const reads = await import("../../src/lib/development/server/drawings/markup-queries");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const idOf = (r: { result?: unknown }) => (r.result as { id?: string }).id!;

loginAs(A);
const c1 = await act(() => acts.createMarkupAction({ revisionId: S.a.r1, page: 1, kind: "issue", geometry: { x: 0.25, y: 0.5 }, body: "Beam clash" }));
check("create pin", ok(c1), JSON.stringify(c1));
const m1 = idOf(c1);
const c2 = await act(() => acts.createMarkupAction({ revisionId: S.a.r2, page: 1, kind: "cloud", geometry: { x: 0.6, y: 0.6, w: -0.2, h: -0.1 }, body: null }));
check("create cloud (negative size normalized)", ok(c2));
const [row] = await sql`select anchor_x, anchor_y, geometry, color, created_by from drawing_markups where id = ${idOf(c2)}`;
check("cloud stored normalized + anchored at centre", Math.abs(row.geometry.x - 0.4) < 1e-9 && row.geometry.w > 0 && Math.abs(row.anchor_x - 0.5) < 1e-9);
check("author colour + creator stamped", /^#/.test(row.color) && row.created_by === A.userId);
check("out-of-range pin clamped to 0..1", await (async () => {
  const r = await act(() => acts.createMarkupAction({ revisionId: S.a.r1, page: 1, kind: "comment", geometry: { x: 5, y: -3 } }));
  const [x] = await sql`select anchor_x, anchor_y from drawing_markups where id = ${idOf(r)}`;
  return ok(r) && x.anchor_x === 1 && x.anchor_y === 0;
})());
check("junk geometry rejected", !ok(await act(() => acts.createMarkupAction({ revisionId: S.a.r1, page: 1, kind: "rect", geometry: { x: 0.1, y: 0.1, w: 0, h: 0 } }))));
check("text without body rejected", !ok(await act(() => acts.createMarkupAction({ revisionId: S.a.r1, page: 1, kind: "text", geometry: { x: 0.1, y: 0.1 } }))));
check("bad kind rejected", !ok(await act(() => acts.createMarkupAction({ revisionId: S.a.r1, page: 1, kind: "zap" as never, geometry: { x: 0, y: 0 } }))));

// sheet read + carry-forward data
const sheet = (await reads.getSheetData(A.orgId, S.a.code))!;
check("sheet read: 2 revisions, 3 markups, author name joined", sheet.revisions.length === 2 && sheet.markups.length === 3 && sheet.markups.some((m) => m.authorName));
const pure = await import("../../src/lib/development/drawings/markup-pure");
check("ghosts for rev B = open markups from rev A", pure.ghostMarkups(sheet.markups, S.a.r2).length === 2 && pure.ghostMarkups(sheet.markups, S.a.r2).every((g) => g.revisionLabel === "A"));

// resolve / reopen
check("resolve", ok(await act(() => acts.setMarkupStatusAction({ id: m1, status: "resolved" }))) && (await sql`select status, resolved_by from drawing_markups where id = ${m1}`)[0].status === "resolved");
check("reopen clears resolver", ok(await act(() => acts.setMarkupStatusAction({ id: m1, status: "open" }))) && (await sql`select resolved_by from drawing_markups where id = ${m1}`)[0].resolved_by === null);
check("edit body", ok(await act(() => acts.updateMarkupBodyAction({ id: m1, body: "Beam clash at gridline C" }))));

// RFI from pin
const rf = await act(() => acts.raiseRfiFromMarkupAction({ id: m1, discipline: "structural", priority: "high" }));
check("raise RFI from pin", ok(rf) && !!(rf.result as { ref?: string }).ref, JSON.stringify(rf));
const [lk] = await sql`select kind, linked_entity_type, linked_entity_id from drawing_markups where id = ${m1}`;
const [rfi] = await sql`select organization_id, project_id, question, discipline from rfis where id = ${lk.linked_entity_id}`;
check("markup linked to the new RFI (kind becomes rfi)", lk.linked_entity_type === "rfi" && lk.kind === "rfi");
check("RFI in org A / right project, prefilled with drawing ref", rfi.organization_id === A.orgId && rfi.project_id === S.a.p && rfi.question.includes(S.a.code) && rfi.question.includes("Rev A") && rfi.question.includes("Beam clash"));
check("second RFI from same pin refused", !ok(await act(() => acts.raiseRfiFromMarkupAction({ id: m1, discipline: "other", priority: "low" }))));
const sheet2 = (await reads.getSheetData(A.orgId, S.a.code))!;
check("sheet read shows linked RFI ref", !!sheet2.markups.find((m) => m.id === m1)?.linkedLabel);

// generic link (punch stored opaque)
const pk = randomUUID();
check("link punch_item (opaque id)", ok(await act(() => acts.linkMarkupAction({ id: idOf(c2), entityType: "punch_item", entityId: pk }))));
check("link unknown entity type rejected", !ok(await act(() => acts.linkMarkupAction({ id: idOf(c2), entityType: "invoice", entityId: pk }))));
check("link RFI that doesn't exist rejected", !ok(await act(() => acts.linkMarkupAction({ id: idOf(c2), entityType: "rfi", entityId: randomUUID() }))));

// ---- org B attacks org A ----
loginAs(B);
check("B cannot create on A's revision", !ok(await act(() => acts.createMarkupAction({ revisionId: S.a.r1, page: 1, kind: "comment", geometry: { x: 0.1, y: 0.1 } }))));
check("B cannot resolve A's markup", !ok(await act(() => acts.setMarkupStatusAction({ id: m1, status: "resolved" }))));
check("B cannot edit A's markup", !ok(await act(() => acts.updateMarkupBodyAction({ id: m1, body: "pwned" }))));
check("B cannot delete A's markup", !ok(await act(() => acts.deleteMarkupAction({ id: m1 }))));
check("B cannot link A's markup", !ok(await act(() => acts.linkMarkupAction({ id: idOf(c2), entityType: "punch_item", entityId: randomUUID() }))));
check("B cannot raise RFI from A's markup", !ok(await act(() => acts.raiseRfiFromMarkupAction({ id: idOf(c2), discipline: "other", priority: "low" }))));
check("B sheet read of A's drawing = null", (await reads.getSheetData(B.orgId, S.a.code)) === null);
check("B scoped loader null for A's markup", (await reads.loadMarkupScoped(B.orgId, m1)) === null);
// B markup must not link A's RFI
const bm = await act(() => acts.createMarkupAction({ revisionId: S.b.r1, page: 1, kind: "comment", geometry: { x: 0.2, y: 0.2 } }));
check("B creates on own revision", ok(bm));
check("B cannot link A's RFI to own markup", !ok(await act(() => acts.linkMarkupAction({ id: idOf(bm), entityType: "rfi", entityId: lk.linked_entity_id }))));
check("B sheet has only its own markups", (await reads.getSheetData(B.orgId, S.b.code))!.markups.length === 1);
const [after] = await sql`select body, status, linked_entity_type from drawing_markups where id = ${m1}`;
check("A's markup untouched by B's attempts", after.body === "Beam clash at gridline C" && after.status === "open");

// delete: author only
loginAs(A);
check("author deletes own markup", ok(await act(() => acts.deleteMarkupAction({ id: idOf(c2) }))) && (await sql`select 1 from drawing_markups where id = ${idOf(c2)}`).length === 0);
// non-author in the same org cannot delete
const authId2 = randomUUID();
await sql`insert into auth.users (id) values (${authId2})`;
const [u2] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${authId2}, ${"other" + tag + "@example.test"}, 'Other', ${A.orgId}) returning id`;
await sql`insert into user_roles (user_id, role_id) select ${u2.id}, id from roles where key = 'super_admin'`;
loginAs({ ...A, authId: authId2, email: "other" + tag + "@example.test", userId: u2.id });
check("non-author cannot delete", !ok(await act(() => acts.deleteMarkupAction({ id: m1 }))));
check("non-author can resolve (team workflow)", ok(await act(() => acts.setMarkupStatusAction({ id: m1, status: "resolved" }))));
await done();

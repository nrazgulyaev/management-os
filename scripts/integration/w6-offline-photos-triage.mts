// W6: (1) idempotent offline photo upload (client_upload_id) through the
// signed-URL attachment pipeline + org scoping; (2) maintenance triage:
// suggestion (guest in-house), confirm/override persistence, SLA mapping,
// org A vs org B.  Needs drizzle/0216 applied. Env: NEXT_PUBLIC_SUPABASE_URL
// + SUPABASE_SERVICE_ROLE_KEY set to dummies (storage HTTP is stubbed).
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag, fd } from "./_harness/world.mts";

let signCalls = 0;
globalThis.fetch = (async (url: string | URL) => {
  const u = String(url);
  if (u.includes("/object/upload/sign/")) {
    signCalls++;
    const path = u.split("/object/upload/sign/")[1];
    return new Response(JSON.stringify({ url: `/object/upload/sign/${path}?token=tok${signCalls}` }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  throw new Error(`network disabled in test: ${u}`);
}) as typeof fetch;

const A = await makeOrg("TriA", "management");
const B = await makeOrg("TriB", "management");

const seed = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mk = async (org: string, n: string) => {
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"tp" + n + tag}, ${"P" + n}, 'Bali') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"tv" + n + tag}, ${"V" + n}, ${"Villa " + n}, ${randomUUID()}, 'ready') returning id`;
    return { p: p.id as string, v: v.id as string };
  };
  const a = await mk(A.orgId, "A");
  const a2 = await mk(A.orgId, "A2");
  const b = await mk(B.orgId, "B");
  // Guest in house at villa A today; none at A2.
  await tx`insert into bookings (villa_id, organization_id, booking_code, status, check_in, check_out, nights, gross_amount)
           values (${a.v}, ${A.orgId}, ${"BK" + tag}, 'checked_in', current_date - 1, current_date + 2, 3, 100)`;
  const tk = async (org: string, villa: string, project: string, code: string, title: string, cat: string, desc = "") =>
    (await tx`insert into maintenance_tickets (ticket_code, villa_id, project_id, title, description, issue_category, severity)
              values (${code + tag}, ${villa}, ${project}, ${title}, ${desc}, ${cat}, 'p2') returning id`)[0].id as string;
  const tAc = await tk(A.orgId, a.v, a.p, "T1", "AC not working in master", "ac");
  const tAcEmpty = await tk(A.orgId, a2.v, a2.p, "T2", "AC not working in master", "ac");
  const tGas = await tk(A.orgId, a2.v, a2.p, "T3", "Gas smell near kitchen", "plumbing");
  const tB = await tk(B.orgId, b.v, b.p, "T4", "Pool pump noisy", "pool");
  return { a, a2, b, tAc, tAcEmpty, tGas, tB };
});

const svc = await import("../../src/features/maintenance/triage-service");
const actions = await import("../../src/features/operations/actions");
const attach = await import("../../src/features/attachments/actions");
const opsSvc = await import("../../src/features/operations/services");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const msg = (r: { result?: unknown }) => (r.result as { error?: string } | undefined)?.error ?? "";

// ---------- triage ----------
check("guest in-house detected (org A villa A)", (await svc.isGuestInHouse(seed.a.v, A.orgId)) === true);
check("no guest at villa A2", (await svc.isGuestInHouse(seed.a2.v, A.orgId)) === false);
check("org B cannot see A's guest via A's villa", (await svc.isGuestInHouse(seed.a.v, B.orgId)) === false);

loginAs(A);
let r = await act(() => actions.triageMaintenanceTicketAction(null, fd({ id: seed.tAc, level: "today" })));
check("accept suggestion (AC + guest in house => today)", ok(r), JSON.stringify(r));
let [t] = await sql`select severity, triage_level, triage_suggested_level, triage_reason, triage_guest_in_house, triage_by, triage_at from maintenance_tickets where id = ${seed.tAc}`;
check("persisted level/suggested/who/when/in-house", t.triage_level === "today" && t.triage_suggested_level === "today" && t.triage_by === A.userId && t.triage_at && t.triage_guest_in_house === true, JSON.stringify(t));
check("SLA mapping: today -> severity p1", t.severity === "p1");

r = await act(() => actions.triageMaintenanceTicketAction(null, fd({ id: seed.tAcEmpty, level: "emergency" })));
check("override without reason rejected", !ok(r) && /reason/i.test(msg(r)), JSON.stringify(r));
r = await act(() => actions.triageMaintenanceTicketAction(null, fd({ id: seed.tAcEmpty, level: "emergency", reason: "Owner arriving tonight" })));
[t] = await sql`select severity, triage_level, triage_suggested_level, triage_reason from maintenance_tickets where id = ${seed.tAcEmpty}`;
check("override saved with reason + suggestion kept", ok(r) && t.triage_level === "emergency" && t.triage_suggested_level === "this_week" && /Owner arriving/.test(t.triage_reason) && t.severity === "p0", JSON.stringify(t));

r = await act(() => actions.triageMaintenanceTicketAction(null, fd({ id: seed.tGas, level: "emergency" })));
check("gas smell suggested emergency -> p0", ok(r) && (await sql`select severity from maintenance_tickets where id=${seed.tGas}`)[0].severity === "p0");

const list = await opsSvc.listMaintenanceTickets({ limit: 50 });
check("list exposes triage fields, org A only", list.length === 3 && list.every((x) => x.id !== seed.tB) && list.find((x) => x.id === seed.tAc)?.triageLevel === "today");

// ---------- org B attacks org A ----------
loginAs(B);
r = await act(() => actions.triageMaintenanceTicketAction(null, fd({ id: seed.tAc, level: "whenever", reason: "x" })));
check("org B cannot triage A's ticket", !ok(r) && /not found/i.test(msg(r)), JSON.stringify(r));
[t] = await sql`select severity, triage_level from maintenance_tickets where id = ${seed.tAc}`;
check("A's ticket untouched by B", t.triage_level === "today" && t.severity === "p1");
const listB = await opsSvc.listMaintenanceTickets({ limit: 50 });
check("org B list has only B's ticket", listB.length === 1 && listB[0].id === seed.tB);
check("org B cannot read A's ticket by id", (await act(() => opsSvc.getMaintenanceTicketById(seed.tAc))).result == null);

// ---------- offline photo idempotency ----------
const cid = randomUUID();
const req = (target: string, id: string, clientId: string) =>
  fd({ target, targetId: id, fileName: "p.jpg", mimeType: "image/jpeg", sizeBytes: 1000, attachmentType: "photo", clientUploadId: clientId });
loginAs(A);
let a1 = await act(() => attach.createSignedUploadUrlAction(null, req("maintenance_ticket", seed.tAc, cid)));
const a1r = a1.result as { ok: boolean; attachmentId?: string; signedUrl?: string };
check("signed upload issued for ticket photo", a1r?.ok && !!a1r.signedUrl, JSON.stringify(a1));
let a2 = await act(() => attach.createSignedUploadUrlAction(null, req("maintenance_ticket", seed.tAc, cid)));
const a2r = a2.result as { ok: boolean; attachmentId?: string };
check("retry before register reuses the same row", a2r?.ok && a2r.attachmentId === a1r.attachmentId);
const reg = await act(() => attach.registerUploadedAttachmentAction(null, fd({ attachmentId: a1r.attachmentId! })));
check("register ok", ok(reg));
let a3 = await act(() => attach.createSignedUploadUrlAction(null, req("maintenance_ticket", seed.tAc, cid)));
check("retry after success => alreadyUploaded, no new URL", (a3.result as { alreadyUploaded?: boolean }).alreadyUploaded === true);
const cnt = await sql`select count(*)::int n from task_attachments where client_upload_id = ${cid}`;
check("exactly one attachment row for the client id", cnt[0].n === 1);

loginAs(B);
const ax = await act(() => attach.createSignedUploadUrlAction(null, req("maintenance_ticket", seed.tAc, randomUUID())));
check("org B cannot attach to A's ticket", !ok(ax), JSON.stringify(ax));
const ay = await act(() => attach.createSignedUploadUrlAction(null, req("maintenance_ticket", seed.tB, cid)));
check("org B cannot hijack A's client_upload_id", !ok(ay), JSON.stringify(ay));
const still = await sql`select count(*)::int n from task_attachments where client_upload_id = ${cid}`;
check("still one row after attack", still[0].n === 1);

done();
await sql.end();

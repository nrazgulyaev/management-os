// Compliance radar on a THROWAWAY local Postgres (after drizzle/0215 is applied):
// register CRUD + renew/renewing/archive, radar read merging existing dated sources,
// daily alert job (thresholds, recipients, idempotency, renewal restarts a cycle),
// and org B attacking org A on every action and the radar read.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("CompA", "management");
const B = await makeOrg("CompB", "management");
const pure = await import("../../src/lib/compliance/compliance-pure");
const today = pure.baliToday();
const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mkProject = async (org: string, name: string, leasehold: string | null) =>
    (await tx`insert into projects (organization_id, slug, name, location, leasehold_until) values (${org}, ${"cp" + name.toLowerCase() + tag + Math.floor(Math.random() * 1e6)}, ${name}, 'Uluwatu', ${leasehold}) returning id`)[0].id as string;
  const pA = await mkProject(A.orgId, "Alpha", plus(200));
  const pB = await mkProject(B.orgId, "Beta", plus(10));
  const mkVilla = async (p: string, code: string) =>
    (await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p}, ${code + tag}, ${code}, ${"Villa " + code}, ${randomUUID()}, 'ready') returning id`)[0].id as string;
  const vA = await mkVilla(pA, "A1");
  const vB = await mkVilla(pB, "B1");
  // existing dated sources
  await tx`insert into documents (organization_id, title, document_type, entity_type, entity_id, expires_at) values (${A.orgId}, 'Pool safety cert', 'certificate', 'villa', ${vA}, now() + interval '20 days')`;
  await tx`insert into documents (organization_id, title, document_type, entity_type, entity_id, expires_at) values (${B.orgId}, 'B secret cert', 'certificate', 'villa', ${vB}, now() + interval '5 days')`;
  await tx`insert into project_permits (organization_id, project_id, permit_type, permit_label, status, expires_at) values (${A.orgId}, ${pA}, 'slf', 'SLF', 'approved', ${plus(45)})`;
  await tx`insert into project_permits (organization_id, project_id, permit_type, permit_label, status, expires_at) values (${B.orgId}, ${pB}, 'slf', 'B SLF', 'approved', ${plus(3)})`;
  const [sA] = await tx`insert into staff (organization_id, full_name, role_label, monthly_rate_minor, villa_id) values (${A.orgId}, 'Made Wayan', 'Gardener', 1000000, ${vA}) returning id`;
  const [sB] = await tx`insert into staff (organization_id, full_name, role_label, monthly_rate_minor) values (${B.orgId}, 'B Staff', 'Gardener', 1000000) returning id`;
  return { pA, pB, vA, vB, sA: sA.id as string, sB: sB.id as string };
});

// second user in A (responsible), plus a director in A for fallback
const respUser = (await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (null, ${"resp" + tag + "@x.test"}, 'Responsible', ${A.orgId}) returning id`)[0].id as string;
const bUser = (await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (null, ${"bu" + tag + "@x.test"}, 'B user', ${B.orgId}) returning id`)[0].id as string;

const actions = await import("../../src/features/compliance/actions");
const server = await import("../../src/features/compliance/server");
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const errOf = (r: { result?: unknown; error?: string }) => (r.result as { error?: string } | undefined)?.error ?? r.error ?? "";
const idOf = (r: { result?: unknown }) => (r.result as { id?: string }).id!;
const base = { category: "licence" as const, title: "Pondok wisata", referenceNumber: "PW-1", expiresOn: plus(25), renewalLeadDays: 60 };

// ---- create / validation ----
loginAs(A);
const c1 = await act(() => actions.createComplianceItemAction({ ...base, villaId: seeded.vA, responsibleUserId: respUser, staffId: seeded.sA }));
check("create item", ok(c1), JSON.stringify(c1));
const id1 = idOf(c1);
const c2 = await act(() => actions.createComplianceItemAction({ category: "insurance", title: "Villa insurance", expiresOn: plus(-5) }));
check("create company-level overdue item", ok(c2));
const id2 = idOf(c2);
check("bad date rejected", !ok(await act(() => actions.createComplianceItemAction({ ...base, expiresOn: "2026-13-45" }))));
check("empty title rejected", !ok(await act(() => actions.createComplianceItemAction({ ...base, title: " " }))));
check("bad link rejected", !ok(await act(() => actions.createComplianceItemAction({ ...base, documentUrl: "javascript:alert(1)" }))));
check("cross-org villa on create rejected", /Villa not found/.test(errOf(await act(() => actions.createComplianceItemAction({ ...base, villaId: seeded.vB })))));
check("cross-org staff on create rejected", /Staff/.test(errOf(await act(() => actions.createComplianceItemAction({ ...base, staffId: seeded.sB })))));
check("cross-org responsible user rejected", /Responsible/.test(errOf(await act(() => actions.createComplianceItemAction({ ...base, responsibleUserId: bUser })))));
check("audit written", Number((await sql`select count(*)::int c from audit_events where entity_type='compliance_item' and entity_id=${id1} and organization_id=${A.orgId}`)[0].c) === 1);

// ---- radar read ----
const radarA = await server.listRadarEntries(A.orgId);
const titles = radarA.map((e) => e.title);
check("radar has register item", titles.includes("Pondok wisata"));
check("radar has document source", titles.includes("Pool safety cert"));
check("radar has permit source", titles.some((t) => t.startsWith("SLF")));
check("radar has leasehold source", titles.includes("Leasehold: Alpha"));
check("radar has overdue item bucketed", radarA.find((e) => e.title === "Villa insurance")?.bucket === "overdue");
check("radar never shows org B data", !titles.some((t) => /B secret|B SLF|Beta/.test(t)));
const radarB = await server.listRadarEntries(B.orgId);
check("org B radar only its own", radarB.length === 3 && !radarB.some((e) => /Pondok|Pool safety|Alpha|SLF$/.test(e.title) && e.villaId === seeded.vA));
check("org B radar excludes org A register", !radarB.some((e) => e.title === "Pondok wisata"));
check("picker options org-scoped", (await server.listPickerOptions(B.orgId)).villas.every((v) => v.id === seeded.vB));
check("getRegisterItem cross-org null", (await server.getRegisterItem(B.orgId, id1)) === null);

// ---- alerts job ----
const notifs = async (org: string) =>
  await sql`select recipient_type, recipient_id, payload, title, dedupe_key from notification_queue where organization_id=${org} and template_key='compliance_expiry'`;
const m1 = await server.runComplianceAlertsForOrg(A.orgId);
const n1 = await notifs(A.orgId);
// 25d (lead 60 → threshold 30): responsible user; overdue insurance → role fan-out (2 roles); doc 20d → threshold 30 → 2 roles; permit 45d → 60 → 2 roles
check("alerts queued for items inside a threshold", m1.queued === 4, JSON.stringify(m1));
check("responsible user gets direct alert", n1.some((n) => n.recipient_type === "internal_user" && n.recipient_id === respUser));
check("unassigned goes to director + operations_manager roles", n1.filter((n) => n.recipient_type === "role").map((n) => (n.payload as { recipientRole: string }).recipientRole).sort().join() === "director,director,director,operations_manager,operations_manager,operations_manager");
check("leasehold at 200d not alerted", !n1.some((n) => /Leasehold/.test(n.title)));
const m2 = await server.runComplianceAlertsForOrg(A.orgId);
check("second run queues nothing (idempotent)", m2.queued === 0 && m2.alreadySent === 4, JSON.stringify(m2));
// even after notifications were delivered (status sent) a rerun must not resend
await sql`update notification_queue set status='sent' where organization_id=${A.orgId} and template_key='compliance_expiry'`;
const m3 = await server.runComplianceAlertsForOrg(A.orgId);
check("no resend after delivery", m3.queued === 0 && (await notifs(A.orgId)).length === n1.length);
check("org B alerts never leak into A", (await notifs(B.orgId)).length === 0);
await server.runComplianceAlertsForOrg(B.orgId);
check("org B own alerts go to org B only", (await notifs(B.orgId)).length > 0 && (await notifs(A.orgId)).length === n1.length);
// time moves: item at 25d reaches 7d → new threshold alert
const later = new Date(Date.parse(`${today}T00:00:00Z`) + 19 * 86_400_000 + 3600_000);
const m4 = await server.runComplianceAlertsForOrg(A.orgId, later);
check("crossing the next threshold alerts once", m4.queued >= 1 && (await notifs(A.orgId)).some((n) => (n.payload as { threshold: number }).threshold === 7));

// ---- renewing / renewed / update / archive ----
check("mark renewing", ok(await act(() => actions.markRenewingAction(id1))));
check("renew requires later date", !ok(await act(() => actions.markRenewedAction(id1, plus(10)))));
check("renew bad date", !ok(await act(() => actions.markRenewedAction(id1, "nope"))));
check("renew ok", ok(await act(() => actions.markRenewedAction(id1, plus(400), "PW-2"))));
const after = await server.getRegisterItem(A.orgId, id1);
check("renewed: new expiry + reference + active", after?.expiresOn === plus(400) && after.referenceNumber === "PW-2" && after.status === "active");
const m5 = await server.runComplianceAlertsForOrg(A.orgId);
check("renewed item not alerted", !(await notifs(A.orgId)).some((n) => (n.payload as { itemKey?: string }).itemKey === `register:${id1}` && Number((n.payload as { threshold: number }).threshold) === 60) && m5.queued === 0);
check("update item", ok(await act(() => actions.updateComplianceItemAction(id1, { ...base, title: "Pondok wisata v2", expiresOn: plus(500) }))));
check("update persisted", (await server.getRegisterItem(A.orgId, id1))?.title === "Pondok wisata v2");
check("archive", ok(await act(() => actions.archiveComplianceItemAction(id2))));
check("archived leaves radar", !(await server.listRadarEntries(A.orgId)).some((e) => e.registerId === id2));
check("audit trail for lifecycle", Number((await sql`select count(*)::int c from audit_events where entity_type='compliance_item' and organization_id=${A.orgId}`)[0].c) >= 6);

// ---- org B attacks org A ----
loginAs(B);
const snap = await sql`select title, expires_on::text e, status from compliance_items where id=${id1}`;
check("B update A item rejected", /not found/i.test(errOf(await act(() => actions.updateComplianceItemAction(id1, { ...base, title: "HACKED" })))));
check("B renewing A item rejected", !ok(await act(() => actions.markRenewingAction(id1))));
check("B renewed A item rejected", !ok(await act(() => actions.markRenewedAction(id1, plus(900)))));
check("B archive A item rejected", !ok(await act(() => actions.archiveComplianceItemAction(id1))));
check("B create on A villa rejected", !ok(await act(() => actions.createComplianceItemAction({ ...base, villaId: seeded.vA }))));
const snap2 = await sql`select title, expires_on::text e, status from compliance_items where id=${id1}`;
check("A item untouched after attacks", JSON.stringify(snap) === JSON.stringify(snap2) && snap2[0].title === "Pondok wisata v2");

await done();

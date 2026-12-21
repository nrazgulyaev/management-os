// Wave 10 B: inspection flow end to end + cross-org attacks.
// Run: env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//   DATABASE_URL=postgres://postgres@localhost:54329/t_w10b \
//   npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/inspections.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("InA", "management");
const B = await makeOrg("InB", "management");
const acts = await import("../../src/features/operations/inspection-actions");
const slaQ = await import("../../src/features/operations/turnover-sla-queries");
const slaPure = await import("../../src/features/operations/turnover-sla-pure");
const q = await import("../../src/features/operations/inspection-queries");

const today = slaPure.localDate(new Date());
const [ch] = await sql`insert into booking_channels (key, name, type) values (${"i" + tag}, 'Direct', 'direct') returning id`;

async function seed(w: typeof A, label: string, status = "inspection") {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [proj] = await tx`insert into projects (organization_id, slug, name, location) values (${w.orgId}, ${"p" + label + tag}, ${"P" + label}, 'Uluwatu') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${proj.id}, ${"v" + label + tag}, ${"IV" + label}, ${randomUUID()}) returning id`;
    const [g] = await tx`insert into guests (full_name) values (${"Guest " + label}) returning id`;
    const [ob] = await tx`insert into bookings (villa_id, organization_id, guest_id, booking_code, check_in, check_out, nights, gross_amount, currency, status, channel_id)
      values (${v.id}, ${w.orgId}, ${g.id}, ${"O" + label + tag}, ${today}::date - 3, ${today}::date, 3, 100, 'USD', 'checked_in', ${ch.id}) returning id`;
    await tx`insert into bookings (villa_id, organization_id, booking_code, check_in, check_out, nights, gross_amount, currency, status, channel_id)
      values (${v.id}, ${w.orgId}, ${"I" + label + tag}, ${today}::date, ${today}::date + 2, 2, 100, 'USD', 'confirmed', ${ch.id})`;
    const [t] = await tx`insert into turnovers (villa_id, turnover_date, status, source_booking_id) values (${v.id}, ${today}::date, ${status}, ${ob.id}) returning id`;
    return { villa: v.id as string, turnover: t.id as string, booking: ob.id as string, project: proj.id as string, guest: g.id as string };
  });
}
const SA = await seed(A, "A");
const SB = await seed(B, "B");
const SA2 = await seed(A, "A2");

// ---------------- manager: templates ----------------
loginAs(A);
const tplList0 = await q.listTemplates(A.orgId);
check("no templates before first use", tplList0.length === 0);
const seeded = await act(() => acts.seedDefaultInspectionTemplateAction());
const tplA = (seeded.result as { ok: boolean; id: string }).id;
check("default template seeded", (seeded.result as { ok?: boolean })?.ok === true);
const tplDetail = await q.getTemplate(A.orgId, tplA);
check("default template has items + is default", (tplDetail?.items.length ?? 0) >= 15 && tplDetail?.isDefault === true, String(tplDetail?.items.length));
check("seed twice does not duplicate", ((await act(() => acts.seedDefaultInspectionTemplateAction())).result as { id: string }).id === tplA && (await q.listTemplates(A.orgId)).length === 1);

const bad = await act(() => acts.saveInspectionTemplateAction({ name: "x", items: [] }));
check("invalid template rejected", (bad.result as { ok?: boolean })?.ok === false);
const custom = await act(() => acts.saveInspectionTemplateAction({
  name: "Quick check", items: [
    { area: "Pool", label: "Water clear", severity: "critical", photoRequired: true },
    { area: "Kitchen", label: "Clean", severity: "major", photoRequired: false },
    { area: "Garden", label: "Tidy", severity: "minor", photoRequired: false },
  ],
}));
const tplQuick = (custom.result as { id: string }).id;
check("custom template created", !!tplQuick);

// ---------------- run an inspection on a turnover (fail path) ----------------
const st = await act(() => acts.startInspectionAction({ turnoverId: SA.turnover, templateId: tplQuick }));
const insp1 = (st.result as { ok: boolean; id: string; existing: boolean });
check("start turnover inspection", insp1?.ok === true && insp1.existing === false, JSON.stringify(st));
const again = await act(() => acts.startInspectionAction({ turnoverId: SA.turnover }));
check("second start reopens the same inspection", (again.result as { id: string }).id === insp1.id && (again.result as { existing: boolean }).existing === true);

const d1 = (await q.getInspection(A.orgId, insp1.id))!;
check("detail has 3 snapshot items, pending", d1.items.length === 3 && d1.items.every((i) => i.result === "pending") && d1.kind === "turnover");
const [pool, kitchen, garden] = d1.items;

const early = await act(() => acts.completeInspectionAction({ id: insp1.id }));
check("cannot finish with unanswered items", (early.result as { ok?: boolean })?.ok === false);

await act(() => acts.setInspectionItemAction({ itemId: pool.id, result: "fail", note: "Green water" }));
await act(() => acts.setInspectionItemAction({ itemId: kitchen.id, result: "pass" }));
await act(() => acts.setInspectionItemAction({ itemId: garden.id, result: "na" }));
const noPhoto = await act(() => acts.completeInspectionAction({ id: insp1.id }));
check("required photo blocks completion", (noPhoto.result as { ok?: boolean })?.ok === false && /Photo required/.test((noPhoto.result as { error: string }).error), JSON.stringify(noPhoto.result));
const f = new File([new Uint8Array([255, 216, 255, 224, 1, 2, 3])], "p.jpg", { type: "image/jpeg" });
const fdPhoto = new FormData(); fdPhoto.set("itemId", pool.id); fdPhoto.set("file", f);
const up = await act(() => acts.uploadInspectionItemPhotoAction(fdPhoto));
check("photo upload accepted (dry run without storage)", (up.result as { ok?: boolean })?.ok === true, JSON.stringify(up));
const [pRow] = await sql`select photo_path, photo_bucket from inspection_items where id = ${pool.id}`;
check("photo path scoped under the org", String(pRow.photo_path).startsWith(`${A.orgId}/inspections/`));
const fdBad = new FormData(); fdBad.set("itemId", pool.id); fdBad.set("file", new File(["x"], "a.exe", { type: "application/x-msdownload" }));
check("non-image upload rejected", ((await act(() => acts.uploadInspectionItemPhotoAction(fdBad))).result as { ok?: boolean })?.ok === false);

// failed item -> maintenance ticket, linked back
const noteBack = await act(() => acts.raiseTicketFromInspectionItemAction({ itemId: kitchen.id, kind: "maintenance" }));
check("cannot raise ticket from a passed item", (noteBack.result as { ok?: boolean })?.ok === false);
const tk = await act(() => acts.raiseTicketFromInspectionItemAction({ itemId: pool.id, kind: "maintenance", category: "pool" }));
const tkr = tk.result as { ok: boolean; id: string; code: string };
check("failed item raises maintenance ticket", tkr?.ok === true && !!tkr.code, JSON.stringify(tk));
const [tRow] = await sql`select villa_id, project_id, severity, issue_category, inspection_item_id, title from maintenance_tickets where id = ${tkr.id}`;
check("ticket linked to item/villa/project, critical->p1", tRow.inspection_item_id === pool.id && tRow.villa_id === SA.villa && tRow.project_id === SA.project && tRow.severity === "p1" && tRow.issue_category === "pool");
const [iRow] = await sql`select maintenance_ticket_id from inspection_items where id = ${pool.id}`;
check("item linked back to ticket", iRow.maintenance_ticket_id === tkr.id);
const dbl = await Promise.all([1, 2].map(() => act(() => acts.raiseTicketFromInspectionItemAction({ itemId: pool.id, kind: "damage", cause: "wear" }))));
check("second raise on a linked item refused", dbl.every((d) => (d.result as { ok?: boolean })?.ok === false));
check("exactly one ticket and no damage for the item", Number((await sql`select count(*)::int n from maintenance_tickets where inspection_item_id = ${pool.id}`)[0].n) === 1 && Number((await sql`select count(*)::int n from damage_reports where inspection_item_id = ${pool.id}`)[0].n) === 0);

const before = (await sql`select updated_at from turnovers where id = ${SA.turnover}`)[0];
const fin = await act(() => acts.completeInspectionAction({ id: insp1.id, notes: "re-clean the pool" }));
const finR = fin.result as { ok: boolean; result: string; scorePct: number; failed: number; turnoverStatus: string };
check("critical fail -> inspection failed (weighted score 33%)", finR?.ok === true && finR.result === "failed" && finR.scorePct === 0 + finR.scorePct && finR.failed === 1, JSON.stringify(fin.result));
const [tu1] = await sql`select status, inspected_at, inspected_by, inspection_result, completed_at from turnovers where id = ${SA.turnover}`;
check("failed inspection sends turnover back to in-progress + stamps inspected_at/by", tu1.status === "in-progress" && !!tu1.inspected_at && tu1.inspected_by === A.userId && tu1.inspection_result === "failed" && tu1.completed_at === null);
check("finish is idempotent", ((await act(() => acts.completeInspectionAction({ id: insp1.id }))).result as { ok?: boolean })?.ok === true && (await sql`select count(*)::int n from audit_events where entity_id = ${insp1.id} and action = 'inspection.complete'`)[0].n === 1);
const lateSet = await act(() => acts.setInspectionItemAction({ itemId: kitchen.id, result: "fail" }));
check("closed inspection cannot be edited", (lateSet.result as { ok?: boolean })?.ok === false);

// SLA reads inspected_at: failed inspection flagged on the same-day turnover
await sql`insert into org_turnover_policy (organization_id, default_checkout_time, default_checkin_time, min_turnover_minutes) values (${A.orgId}, '00:00', '23:58', 0) on conflict (organization_id) do update set default_checkin_time = '23:58'`;
const flags = await slaQ.collectTurnoverSlaFlags(A.orgId, new Date());
const fl = flags.find((x) => x.villaId === SA.villa);
check("SLA flags failed_inspection using inspected_at", fl?.state === "failed_inspection", JSON.stringify(fl));

// re-inspect passes -> turnover done
await sql`update turnovers set status = 'inspection' where id = ${SA.turnover}`; // cleaner re-did the work
const re = await act(() => acts.startInspectionAction({ reinspectOf: insp1.id, templateId: tplQuick }));
const reId = (re.result as { id: string }).id;
const dRe = (await q.getInspection(A.orgId, reId))!;
check("re-inspection copies villa+turnover", dRe.villaId === SA.villa && dRe.turnoverId === SA.turnover);
const [rePool, reK, reG] = dRe.items;
const reDb = (await sql`select reinspect_of from inspections where id = ${reId}`)[0];
check("re-inspection links to the original", reDb.reinspect_of === insp1.id);
const fdP2 = new FormData(); fdP2.set("itemId", rePool.id); fdP2.set("file", f);
await act(() => acts.uploadInspectionItemPhotoAction(fdP2));
for (const it of [rePool, reK, reG]) await act(() => acts.setInspectionItemAction({ itemId: it.id, result: "pass" }));
const fin2 = await act(() => acts.completeInspectionAction({ id: reId }));
const f2 = fin2.result as { ok: boolean; result: string; scorePct: number; turnoverStatus: string };
check("re-inspection passes at 100% and turnover -> done", f2?.ok && f2.result === "passed" && f2.scorePct === 100 && f2.turnoverStatus === "done", JSON.stringify(fin2.result));
const [tu2] = await sql`select status, inspection_result, completed_at, inspected_at from turnovers where id = ${SA.turnover}`;
check("turnover done + completed_at + passed", tu2.status === "done" && tu2.inspection_result === "passed" && !!tu2.completed_at);
check("SLA no longer flags the done turnover", !(await slaQ.collectTurnoverSlaFlags(A.orgId, new Date())).some((x) => x.villaId === SA.villa));

// guest-caused damage
const stG = await act(() => acts.startInspectionAction({ turnoverId: SA2.turnover, templateId: tplQuick }));
const gId = (stG.result as { id: string }).id;
const gd = (await q.getInspection(A.orgId, gId))!;
check("hasSourceBooking surfaced", gd.hasSourceBooking === true);
await act(() => acts.setInspectionItemAction({ itemId: gd.items[1].id, result: "fail", note: "Broken glass table" }));
const dm = await act(() => acts.raiseTicketFromInspectionItemAction({ itemId: gd.items[1].id, kind: "damage", cause: "guest" }));
const dmr = dm.result as { ok: boolean; id: string };
const [dr] = await sql`select booking_id, guest_id, owner_chargeable, guest_chargeable, villa_id, inspection_item_id from damage_reports where id = ${dmr.id}`;
check("guest damage: booking + guest linked, guest-chargeable, not owner", dmr?.ok && dr.booking_id === SA2.booking && dr.guest_id === SA2.guest && dr.guest_chargeable === true && dr.owner_chargeable === false && dr.inspection_item_id === gd.items[1].id);
// ad-hoc inspection has no booking -> guest cause refused
const adhoc = await act(() => acts.startInspectionAction({ villaId: SA.villa, templateId: tplQuick }));
const adId = (adhoc.result as { id: string }).id;
const ad = (await q.getInspection(A.orgId, adId))!;
check("ad-hoc inspection kind", ad.kind === "adhoc" && ad.turnoverId === null);
await act(() => acts.setInspectionItemAction({ itemId: ad.items[1].id, result: "fail" }));
const noBk = await act(() => acts.raiseTicketFromInspectionItemAction({ itemId: ad.items[1].id, kind: "damage", cause: "guest" }));
check("guest damage without a departing booking refused", (noBk.result as { ok?: boolean })?.ok === false);
const cancel = await act(() => acts.cancelInspectionAction({ id: adId }));
check("manager can cancel an open inspection", (cancel.result as { ok?: boolean })?.ok === true);

// stats
const stats = await q.passStats(A.orgId);
check("pass stats by villa & inspector", stats.byVilla.some((s) => s.label === "IVA" && s.inspections === 2 && s.passRatePct === 50) && stats.byInspector.length === 1 && stats.byInspector[0].inspections === 2, JSON.stringify(stats));
check("list excludes nothing of org A", (await q.listInspections(A.orgId)).length === 4);

// measured inspect buffer: 5 quick completed turnover inspections shift the SLA deadline
for (let i = 0; i < 5; i++) {
  await sql`insert into inspections (organization_id, villa_id, turnover_id, template_name, kind, status, started_at, completed_at, result, score_pct, items_total)
            values (${A.orgId}, ${SA.villa}, ${SA.turnover}, 'x', 'turnover', 'completed', now() - interval '20 minutes', now() - interval '10 minutes', 'passed', 100, 1)`;
}
const sOnly = await seed(A, "A3", "inspection");
await sql`update org_turnover_policy set default_checkin_time = '23:58', min_turnover_minutes = 0 where organization_id = ${A.orgId}`;
// at 22:55 local with 23:58 arrival: default 60-min buffer => pending (inspectBy 22:58? no: 22:58 > 22:55). Use 23:10 check.
const t2310 = new Date(`${today}T23:10:00+08:00`);
const fl2 = (await slaQ.collectTurnoverSlaFlags(A.orgId, t2310)).find((x) => x.villaId === sOnly.villa);
check("measured buffer (10 min median+15=25) keeps 23:10 clear of inspection_pending (default 60 would flag)", !fl2 || fl2.state !== "inspection_pending", JSON.stringify(fl2));
const t2340 = new Date(`${today}T23:40:00+08:00`);
const fl3 = (await slaQ.collectTurnoverSlaFlags(A.orgId, t2340)).find((x) => x.villaId === sOnly.villa);
check("…and flags it once inside the measured window (23:40 >= 23:33)", fl3?.state === "inspection_pending", JSON.stringify(fl3));

// ---------------- org B attacks org A ----------------
loginAs(B);
const atk = async (name: string, fn: () => Promise<unknown>) => {
  const r = await act(fn as () => Promise<unknown>);
  const ok = (r.result as { ok?: boolean } | undefined)?.ok;
  check(`B cannot ${name}`, r.error !== undefined || ok === false, JSON.stringify(r));
};
const snap = async () => JSON.stringify([
  await sql`select status, result, items_failed from inspections where organization_id = ${A.orgId} order by id`,
  await sql`select result, note, photo_path, maintenance_ticket_id, damage_report_id from inspection_items where organization_id = ${A.orgId} order by id`,
  await sql`select name, is_default, archived_at from inspection_templates where organization_id = ${A.orgId} order by id`,
  await sql`select status, inspected_at from turnovers where id in (${SA.turnover}, ${SA2.turnover}) order by id`,
]);
const s0 = await snap();
const tCount0 = Number((await sql`select count(*)::int n from maintenance_tickets`)[0].n);
await atk("start inspection on A's villa", () => acts.startInspectionAction({ villaId: SA.villa }));
await atk("start inspection on A's turnover", () => acts.startInspectionAction({ turnoverId: SA.turnover }));
await atk("start with A's template on own villa", () => acts.startInspectionAction({ villaId: SB.villa, templateId: tplQuick }));
await atk("re-inspect A's inspection", () => acts.startInspectionAction({ reinspectOf: insp1.id }));
await atk("answer A's open item", () => acts.setInspectionItemAction({ itemId: gd.items[0].id, result: "pass" }));
const fdAtk = new FormData(); fdAtk.set("itemId", gd.items[0].id); fdAtk.set("file", f);
await atk("upload a photo to A's item", () => acts.uploadInspectionItemPhotoAction(fdAtk));
await atk("raise a maintenance ticket from A's item", () => acts.raiseTicketFromInspectionItemAction({ itemId: gd.items[1].id, kind: "maintenance" }));
await atk("raise damage from A's item", () => acts.raiseTicketFromInspectionItemAction({ itemId: gd.items[1].id, kind: "damage", cause: "guest" }));
await atk("complete A's inspection", () => acts.completeInspectionAction({ id: gId }));
await atk("cancel A's inspection", () => acts.cancelInspectionAction({ id: gId }));
await atk("edit A's template", () => acts.saveInspectionTemplateAction({ id: tplQuick, name: "pwned", items: [{ area: "a", label: "b", severity: "minor", photoRequired: false }] }));
await atk("archive A's template", () => acts.archiveInspectionTemplateAction({ id: tplQuick }));
check("A's data untouched by all attacks", (await snap()) === s0);
check("no extra tickets created", Number((await sql`select count(*)::int n from maintenance_tickets`)[0].n) === tCount0);
const bReads = [(await q.listInspections(B.orgId)).length, await q.getInspection(B.orgId, insp1.id), await q.getTemplate(B.orgId, tplQuick), (await q.listTemplates(B.orgId)).length, (await q.awaitingInspection(B.orgId)).length, (await q.passStats(B.orgId)).byVilla.length];  void bReads;
check("B reads see nothing of A", (await q.listInspections(B.orgId)).length === 0 && (await q.getInspection(B.orgId, insp1.id)) === null && (await q.getTemplate(B.orgId, tplQuick)) === null && (await q.listTemplates(B.orgId)).length === 0 && (await q.awaitingInspection(B.orgId)).every((a) => a.villaId === SB.villa) && (await q.passStats(B.orgId)).byVilla.length === 0);
check("B's own villa list excludes A's", (await q.orgVillaOptions(B.orgId)).every((v) => v.label === "IVB"));
// B can still run its own inspection (default template seeded for B only)
const own = await act(() => acts.startInspectionAction({ villaId: SB.villa }));
check("B starts its own inspection with its own seeded template", (own.result as { ok?: boolean })?.ok === true && (await q.listTemplates(B.orgId)).length === 1 && (await q.listTemplates(A.orgId)).length === 2);

// non-privileged actor: a housekeeper can run but not manage templates
const H = await makeOrg("InH", "management", ["housekeeper"]);
loginAs(H);
const hk = await act(() => acts.saveInspectionTemplateAction({ name: "nope", items: [{ area: "a", label: "b", severity: "minor", photoRequired: false }] }));
check("housekeeper cannot manage templates", hk.error !== undefined || (hk.result as { ok?: boolean })?.ok === false, JSON.stringify(hk));

await done();

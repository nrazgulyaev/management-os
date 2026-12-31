// The owner's way from an agreement to their own dates, with a neighbour owner
// and another company looking on, on a THROWAWAY local Postgres. Run:
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test \
//     DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/owner-onboarding.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, fd, tag, type World } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("OwnA", "management");
const B = await makeOrg("OwnB", "management");
const one = async (q: Promise<readonly unknown[]>) => ((await q) as Array<{ id: string }>)[0].id;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const project = (org: string, k: string) => one(sql`insert into projects (organization_id, slug, name, location) values (${org}, ${k + tag}, ${k}, 'Ubud') returning id`);
const asset = await one(sql`select id from asset_types limit 1`).catch(async () => one(sql`insert into asset_types (key, name) values (${"v" + tag}, 'Villa') returning id`));
const villa = (p: string, k: string) => one(sql`insert into villas (project_id, slug, unit_code, name, asset_type_id, built_area_sqm) values (${p}, ${k + tag}, ${k + tag}, ${k}, ${asset}, 120) returning id`);
const owner = async (org: string, k: string, villaId: string): Promise<World & { ownerId: string }> => {
  const ownerId = await one(sql`insert into owners (organization_id, display_name, legal_name, email) values (${org}, ${k}, ${k + " Legal"}, ${k + tag + "@example.test"}) returning id`);
  await sql`insert into ownership_shares (organization_id, owner_id, villa_id, share_percent, starts_on, status) values (${org}, ${ownerId}, ${villaId}, 100, '2026-01-01', 'active')`;
  const authId = randomUUID();
  const email = `${k}-${tag}@example.test`.toLowerCase();
  await sql`insert into auth.users (id) values (${authId})`;
  const userId = await one(sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${authId}, ${email}, ${k}, ${org}) returning id`);
  await sql`insert into user_roles (user_id, role_id) select ${userId}, id from roles where key = 'investor_owner'`;
  await sql`insert into app_users_owners (app_user_id, owner_id, grant_type, status) values (${userId}, ${ownerId}, 'owner_portal', 'active')`;
  return { orgId: org, userId, authId, email, ownerId };
};
const pa = await project(A.orgId, "pa");
const pb = await project(B.orgId, "pb");
const [va, vb, vx] = [await villa(pa, "va"), await villa(pa, "vb"), await villa(pb, "vx")];
const ann = await owner(A.orgId, "Ann", va);
const ben = await owner(A.orgId, "Ben", vb);
const eve = await owner(B.orgId, "Eve", vx);

const agr = await import("../../src/features/owner-agreements/actions");
const q = await import("../../src/features/owner-agreements/queries");
const stays = await import("../../src/features/owner-portal/stay-actions");
const cal = await import("../../src/features/owner-portal/stay-calendar");
const access = await import("../../src/features/owner-portal/document-access");
const staff = await import("../../src/features/owner-stays/actions");
const store = await import("../../src/features/storage/storage-service");

const form = (o: Record<string, string>, villaIds: string[]) => {
  const f = fd({ id: "", endsOn: "", noticeDays: "90", freeNights: "5", included: "", special: "", startsOn: day(0), fee: "20", ...o });
  for (const v of villaIds) f.append("villaIds", v);
  return f;
};
const text = (r: { result?: unknown; error?: string }) => JSON.stringify(r.result ?? r.error);
const ok = (r: { result?: { ok: boolean } }) => r.result?.ok === true;

// ---- the agreement ----
loginAs(A);
check("a villa of somebody else is refused", !ok(await act(() => agr.saveAgreementAction(form({ ownerId: ann.ownerId }, [vb])))));
check("an owner of another company is refused", !ok(await act(() => agr.saveAgreementAction(form({ ownerId: eve.ownerId }, [vx])))));
const made = await act(() => agr.saveAgreementAction(form({ ownerId: ann.ownerId }, [va])));
check("a draft is saved", ok(made), text(made));
const id = made.result && made.result.ok ? made.result.id : "";
check("the owner does not see a draft", (await q.agreementsForOwner(ann.ownerId)).length === 0);
check("it is not sent without our company", !ok(await act(() => agr.sendAgreementAction(id))));
await sql`insert into org_invoice_settings (organization_id, legal_name, signatory_name) values (${A.orgId}, 'PT Contoh', 'A Person')`;
const sent = await act(() => agr.sendAgreementAction(id));
check("it is sent", ok(sent), text(sent));
loginAs(B);
check("another company cannot take it back", !ok(await act(() => agr.takeBackAgreementAction(id))));
check("another company cannot read it", (await q.getAgreement(B.orgId, id)) === null);

const [view] = await q.agreementsForOwner(ann.ownerId);
const hash = view.row.termsHash!;
check("the sent terms carry our company", view.terms.company.legalName === "PT Contoh");
loginAs(ben);
check("a neighbour cannot confirm it", !ok(await act(() => agr.confirmAgreementAction({ id, name: "Ben Legal", termsHash: hash, agreed: true }))));
loginAs(ann);
check("other terms are not confirmed", !ok(await act(() => agr.confirmAgreementAction({ id, name: "Ann Legal", termsHash: "0".repeat(64), agreed: true }))));
check("no tick, no agreement", !ok(await act(() => agr.confirmAgreementAction({ id, name: "Ann Legal", termsHash: hash, agreed: false }))));
const yes = await act(() => agr.confirmAgreementAction({ id, name: "Ann Legal", termsHash: hash, agreed: true }));
check("the owner confirms", ok(yes), text(yes));
check("a second time is refused", !ok(await act(() => agr.confirmAgreementAction({ id, name: "Ann Legal", termsHash: hash, agreed: true }))));
const [rate] = await sql`select commission_pct::float8 as pct from owner_commission_rates where owner_id = ${ann.ownerId}`;
check("the fee reaches the statements", rate?.pct === 0.2, String(rate?.pct));
loginAs(A);
await sql`update org_invoice_settings set legal_name = 'PT Lain' where organization_id = ${A.orgId}`;
check("a confirmed agreement keeps the company it was signed with", (await q.getAgreement(A.orgId, id))?.terms.company.legalName === "PT Contoh");
const twice = await act(() => agr.saveAgreementAction(form({ ownerId: ann.ownerId }, [va])));
if (twice.result?.ok) check("a second agreement for the same days is not sent", !ok(await act(() => agr.sendAgreementAction((twice.result as { id: string }).id))));
else check("a second agreement for the same days is refused", true);

// ---- papers ----
const paper = (entity: string, entityId: string, shown: boolean) =>
  one(sql`insert into documents (organization_id, title, document_type, entity_type, entity_id, visibility, visible_to_owner) values (${A.orgId}, 'Paper', 'contract', ${entity}, ${entityId}, ${shown ? "owner" : "internal"}, ${shown}) returning id`);
const [mine, hidden, bens, bensVilla, common] = [await paper("owner", ann.ownerId, true), await paper("owner", ann.ownerId, false), await paper("owner", ben.ownerId, true), await paper("villa", vb, true), await paper("project", pa, true)];
loginAs(ann);
check("own paper opens", await access.ownerCanAccessDocument(mine));
check("own paper that is not shared yet stays closed", !(await access.ownerCanAccessDocument(hidden)));
check("a neighbour's paper stays closed", !(await access.ownerCanAccessDocument(bens)));
check("a paper of a neighbour's villa stays closed", !(await access.ownerCanAccessDocument(bensVilla)));
check("a paper of the complex opens", await access.ownerCanAccessDocument(common));
await sql`update owner_agreements set document_id = ${mine} where id = ${id}`.catch((e) => check("contract linked", false, e.message));
const gone = await store.deleteDocument(mine, A.orgId);
check("the contract of an agreement cannot be deleted among documents", !gone.ok, gone.error);

// ---- own dates ----
await sql`insert into bookings (organization_id, booking_code, villa_id, check_in, check_out, nights, gross_amount, status) values (${A.orgId}, ${"bk" + tag}, ${va}, ${day(20)}, ${day(25)}, 5, 1000, 'confirmed')`;
const ask = (villaId: string, from: number, to: number) => act(() => stays.askForStayAction({ villaId, from: day(from), to: day(to), guests: 2, note: "" }));
check("nights of a guest are refused", !ok(await ask(va, 22, 27)));
check("past dates are refused", !ok(await ask(va, -3, 2)));
check("a neighbour's villa is refused", !ok(await ask(vb, 30, 33)));
const asked = await ask(va, 25, 28);
check("the day a guest leaves is free", ok(asked), text(asked));
check("the same nights cannot be asked for twice", !ok(await ask(va, 27, 30)));
const requestId = asked.result && asked.result.ok ? asked.result.id : "";
const later = await ask(va, 40, 45);
const [r1, r2] = [await sql`select allowance_nights_applied as free from owner_stay_requests where id = ${requestId}`, later.result?.ok ? await sql`select allowance_nights_applied as free from owner_stay_requests where id = ${later.result.id}` : [{ free: -1 }]];
const sameYear = day(25).slice(0, 4) === day(40).slice(0, 4);
check("two waiting requests do not both use the last free nights", r1[0].free === 3 && r2[0].free === (sameYear ? 2 : 5), `${r1[0].free} ${r2[0].free}`);
loginAs(ben);
check("a neighbour cannot cancel", !ok(await act(() => stays.cancelStayAction(requestId))));
loginAs(B);
check("another company cannot approve", !ok(await act(() => staff.approveOwnerStayRequestAction(null, fd({ id: requestId, decision: "approved" })))));
loginAs(A);
const approved = await act(() => staff.approveOwnerStayRequestAction(null, fd({ id: requestId, decision: "approved" })));
check("the manager approves", ok(approved), text(approved));
const pool = await one(sql`insert into villa_pools (organization_id, project_id, name) values (${A.orgId}, ${pa}, 'Two bedrooms') returning id`);
for (const v of [va, vb]) await sql`insert into villa_pool_members (organization_id, pool_id, villa_id, from_date) values (${A.orgId}, ${pool}, ${v}, '2026-01-01')`;
const seen = (await cal.getStayCalendar(ann.ownerId)).villas[0];
check("the calendar shows the stay once and the guest", seen.ranges.filter((r) => r.kind === "mine").length === 1 && seen.ranges.some((r) => r.kind === "guest"), JSON.stringify(seen.ranges));
check("the calendar names the villa's pool", seen.pool?.name === "Two bedrooms" && seen.pool.others === 1, JSON.stringify(seen.pool));
check("a villa of another company is in no pool", (await cal.getStayCalendar(eve.ownerId)).villas[0].pool === null);
check("the calendar knows the agreed free nights", seen.freeNights === 5);
check("a neighbour's calendar shows none of it", (await cal.getStayCalendar(ben.ownerId)).villas.every((v) => v.ranges.length === 0));
loginAs(ann);
const cancelled = await act(() => stays.cancelStayAction(requestId));
check("the owner cancels before it begins", ok(cancelled), text(cancelled));
check("the nights are free again", ok(await ask(va, 25, 28)));

const shares = await import("../../src/features/shares/actions");
loginAs(A);
const { listStatementTargets } = await import("../../src/features/finance/statement-generator");
const { getDb } = await import("../../src/lib/db/client");
const vc = await villa(pa, "vc");
const own = async (id: string) => sql`select o.display_name as name, s.share_percent::float as pct, s.starts_on::text as from, s.ends_on::text as to, s.status, s.model, s.project_id from ownership_shares s join owners o on o.id = s.owner_id where s.villa_id = ${id} order by s.created_at`;
const set = (o: Record<string, string>) => act(() => shares.createShareAction(null, fd({ villaId: vc, ...o })));
const month = (n: number) => { const d = new Date(`${day(0).slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const book = (m: string, k: string) => sql`insert into bookings (organization_id, booking_code, villa_id, check_in, check_out, nights, gross_amount, status) values (${A.orgId}, ${k + tag}, ${vc}, ${m + "-10"}, ${m + "-12"}, 2, 1000, 'confirmed')`;
await book(month(-3), "c1"); await book(month(-1), "c2"); await book(month(0), "c3");
const [cy] = await sql`insert into owners (organization_id, type, display_name, status) values (${A.orgId}, 'individual', ${"Cy" + tag}, 'active') returning id, display_name as name`;

const whole = await act(() => shares.createShareAction(null, fd({ ownerId: ben.ownerId, model: "pooled", projectId: pa })));
check("a share of a whole complex is refused", !ok(whole), text(whole));
await set({ ownerId: ben.ownerId });
let rows = await own(vc);
check("owner and villa are enough: whole villa, from its first booking", rows.length === 1 && rows[0].pct === 100 && rows[0].from === month(-3) + "-01" && rows[0].to === null && rows[0].model === "individual" && !rows[0].project_id, JSON.stringify(rows));
check("the villa is in the owner's calendar", (await cal.getStayCalendar(ben.ownerId)).villas.some((v) => v.id === vc));
check("the same owner twice is refused", !ok(await set({ ownerId: ben.ownerId })));
const silent = await set({ ownerId: cy.id });
check("a taken villa asks what changed", !ok(silent), text(silent));
await set({ ownerId: cy.id, change: "together", sharePercent: "40" });
rows = await own(vc);
check("together: the first owner keeps the rest, from the same day", rows[0].pct === 60 && rows[1].pct === 40 && rows[1].from === rows[0].from, JSON.stringify(rows));

await sql`delete from ownership_shares where villa_id = ${vc} and owner_id = ${cy.id}`;
await sql`update ownership_shares set share_percent = 100 where villa_id = ${vc}`;
check("a handover month that is not offered is refused", !ok(await set({ ownerId: cy.id, change: "sold", month: month(1) })));
await set({ ownerId: cy.id, change: "sold", month: month(0) });
rows = await own(vc);
check("sold: months do not overlap", rows[0].status === "ended" && rows[0].to! < rows[1].from && rows[1].from === month(0) + "-01" && rows[1].pct === 100, JSON.stringify(rows));
const who = async (m: string) => (await listStatementTargets(getDb()!, A.orgId, m + "-01")).filter((t) => t.villa_id === vc).map((t) => (t.owner_id === cy.id ? "cy" : "ben")).join();
check("each month has a statement for one owner only", (await who(month(-1))) === "ben" && (await who(month(0))) === "cy", `${await who(month(-1))} ${await who(month(0))}`);
check("a sold villa leaves the last owner's calendar", !(await cal.getStayCalendar(ben.ownerId)).villas.some((v) => v.id === vc));

const vd = await villa(pa, "vd");
await set({ villaId: vd, ownerId: ben.ownerId });
await set({ villaId: vd, ownerId: cy.id, change: "mistake" });
rows = await own(vd);
check("a mistake gives every month to the right owner", rows[0].status === "ended" && rows[0].to === null && rows[1].from === rows[0].from && rows[1].pct === 100, JSON.stringify(rows));

const { onboardOwnerAction, updateOwnerAction } = await import("../../src/features/owners/actions");
const { getOwnerById } = await import("../../src/features/owners/services");
const mira = (await act(() => onboardOwnerAction({ displayName: "Mira", legalName: "PT Mira Kita", email: `mira-${tag}@example.test`, kind: "foreign_owned_company" }))) as { result?: { ownerId?: string } };
const miraId = mira.result!.ownerId!;
const scheme = async () => (await sql`select o.type, t.holding, t.company_name as company, t.confirmed_by_name as by, (select count(*)::int from owner_tax_rules r where r.owner_id = o.id) as rules from owners o left join owner_tax_terms t on t.owner_id = o.id where o.id = ${miraId}`)[0]!;
check("a new PT PMA is a company, kept in the owner's scheme, with no tax set", JSON.stringify(await scheme()) === JSON.stringify({ type: "company", holding: "foreign_owned_company", company: "PT Mira Kita", by: null, rules: 0 }), JSON.stringify(await scheme()));
await sql`update owner_tax_terms set confirmed_by_name = 'Adviser', confirmed_on = '2026-12-01' where owner_id = ${miraId}`;
const edit = (kind: string) => act(() => updateOwnerAction(null, fd({ id: miraId, displayName: "Mira", legalName: "PT Mira Kita", status: "active", kind })));
await edit("foreign_owned_company");
check("saving the same kind keeps the adviser's confirmation", (await scheme()).by === "Adviser");
await edit("company_abroad");
check("another kind needs a new confirmation", (await scheme()).holding === "company_abroad" && (await scheme()).by === null, JSON.stringify(await scheme()));
await edit("individual");
check("a person again", (await getOwnerById(miraId))?.kind === "individual" && (await scheme()).type === "individual" && (await scheme()).holding === "personal", JSON.stringify(await scheme()));
loginAs(B);
check("another company cannot change the owner", !ok(await edit("local_company")) && (await scheme()).holding === "personal");

await done();

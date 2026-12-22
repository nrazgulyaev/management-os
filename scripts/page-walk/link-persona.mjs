// Generic filler rows are not attached to any persona, so portal detail pages
// answered 404 for them. Point one row of each kind at the signed-in persona.
//   DATABASE_URL=... node scripts/page-walk/link-persona.mjs
import path from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { OUT, localDatabaseUrl } from "./env.mjs";

const fx = JSON.parse(readFileSync(path.join(OUT, "fixtures.json"), "utf8"));
const org = fx.orgs.rich;
const sql = postgres(localDatabaseUrl(), { max: 1, onnotice: () => {} });
await sql`set session_replication_role = replica`;

const one = async (q) => (await q)[0];
const investor = await one(sql`select investor_id as id from app_users_investors where app_user_id = ${fx.personas.investor.appUserId} limit 1`);
const owner = await one(sql`select owner_id as id from app_users_owners where app_user_id = ${fx.personas.owner.appUserId} limit 1`);
const buyer = await one(sql`select id, contact_id, primary_email from buyers where supabase_user_id = ${fx.personas.buyer.sub} limit 1`);
const project = await one(sql`select id from projects where organization_id = ${org} order by created_at limit 1`);
const booking = await one(sql`select booking_id as id, id as token_id from guest_stay_tokens where token_prefix = ${fx.tokens.stay.slice(0, 8)} limit 1`);
console.log({ investor: !!investor, owner: !!owner, buyer: !!buyer, project: !!project, booking: !!booking });

// every statement stays inside the rich org: moving rows across orgs fakes leaks
const steps = {
  buyerContact: () => sql`update buyers set primary_email = coalesce(primary_email, ${fx.personas.buyer.email}) where id = ${buyer.id}`,
  reports: () => sql`update buyer_progress_reports set status = 'published' where organization_id = ${org}`,
  buyerEsign: () => sql`update esign_envelopes set subject_type = 'contract_group', signer_email = ${buyer.primary_email ?? fx.personas.buyer.email}
    where id = (select e.id from esign_envelopes e join contract_groups g on g.id = e.contract_group_id and g.organization_id = e.organization_id
                 where e.organization_id = ${org} limit 1)`,
  digests: () => sql`update executive_digests set organization_id = ${org} where organization_id is null`,
  ownerStatements: () => sql`update owner_statements set owner_id = ${owner.id}, status = 'issued', owner_state = 'pending'
    where id in (select distinct on (villa_id, period_month) id from owner_statements where organization_id = ${org} order by villa_id, period_month, created_at desc)
      and not exists (select 1 from owner_statements mine where mine.owner_id = ${owner.id})`,
  disputes: () => sql`update owner_threads set kind = 'dispute', owner_id = ${owner.id}, related_entity_id = (select id from owner_statements where organization_id = ${org} limit 1) where organization_id = ${org}`,
  bookings: () => sql`update owner_booking_summaries set owner_id = ${owner.id}, owner_visible = true where organization_id = ${org}`,
  stays: () => sql`update owner_stay_requests set owner_id = ${owner.id} where organization_id = ${org}`,
  capitalCalls: () => sql`update capital_calls set status = 'issued' where organization_id = ${org}`,
  callAllocations: () => sql`update capital_call_allocations a set investor_id = ${investor.id} from capital_calls c where c.id = a.call_id and c.organization_id = ${org}`,
  dataRoom: async () => {
    await sql`update data_rooms set status = 'active' where organization_id = ${org}`;
    await sql`update data_room_grants set organization_id = ${org}, investor_id = ${investor.id}, prospect_id = null, revoked_at = null, expires_at = now() + interval '30 days',
      room_id = (select id from data_rooms where organization_id = ${org} limit 1) where id = (select id from data_room_grants limit 1)`;
  },
  commitments: () => sql`update capital_commitments set investor_id = ${investor.id} where organization_id = ${org}`,
  distributions: () => sql`update distribution_allocations set organization_id = ${org},
    commitment_id = (select id from capital_commitments where organization_id = ${org} limit 1),
    distribution_id = (select id from distributions where organization_id = ${org} limit 1)`,
  updates: async () => {
    await sql`update investor_updates set status = 'sent', sent_at = now(),
      sent_snapshot = jsonb_build_object('bodies', bodies, 'facts', facts)
      where organization_id = ${org}`;
    await sql`update investor_update_deliveries set organization_id = ${org}, investor_id = ${investor.id},
      update_id = (select id from investor_updates where organization_id = ${org} limit 1) where id = (select id from investor_update_deliveries limit 1)`;
  },
  boq: async () => {
    await sql`update boq_documents set project_id = ${project.id} where organization_id = ${org}`;
    await sql`update boq_items set section_id = (select s.id from boq_sections s join boq_documents d on d.id = s.boq_document_id where d.organization_id = ${org} limit 1) where organization_id = ${org}`;
  },
  task: () => sql`insert into project_tasks (organization_id, task_code, name, work_package_id, planned_start, planned_finish, duration_days) select ${org}, 'pw-task-1', 'Walk task', coalesce((select id from work_packages where organization_id = ${org} limit 1), gen_random_uuid()), current_date, current_date + 5, 5
    where not exists (select 1 from project_tasks where organization_id = ${org})`,
  providers: () => sql`update payment_processor_connections set organization_id = ${org} where id = (select id from payment_processor_connections limit 1)`,
  rfis: () => sql`update rfis set project_id = ${project.id} where organization_id = ${org}`,
  risks: () => sql`update project_risks set project_id = ${project.id} where organization_id = ${org}`,
  requests: () => sql`update service_requests set booking_id = ${booking.id} where request_code like 'pw-%'`,
  orders: () => sql`update guest_service_orders set booking_id = ${booking.id}, guest_stay_token_id = ${booking.token_id}
    where id = (select o.id from guest_service_orders o join villas v on v.id = o.villa_id join projects p on p.id = v.project_id where p.organization_id = ${org} limit 1)`,
  reconciliation: () => sql`insert into direct_booking_finance_links (organization_id, link_code, request_id, hold_id, gross_amount_minor, currency)
    select ${org}, 'pw-link-1', gen_random_uuid(), gen_random_uuid(), 10000, 'USD'
    where not exists (select 1 from direct_booking_finance_links where organization_id = ${org})`,
  notification: () => sql`insert into notifications (user_id, org_id, title, body, type) select ${fx.personas.admin.appUserId}, ${org}, 'Walk digest', 'Body', 'digest'
    where not exists (select 1 from notifications where user_id = ${fx.personas.admin.appUserId})`,
  buyerReport: () => sql`update buyer_progress_reports r set status = 'published', project_id = u.project_id
    from (select v.project_id from buyer_unit_assignments a join villas v on v.id = a.unit_id where a.buyer_id = ${buyer.id} limit 1) u where r.organization_id = ${org}`,
};
for (const [name, run] of Object.entries(steps)) await run().catch((e) => console.log("link", name, "failed:", e.message));
// ids that only this persona can open, for pages with no link to harvest
const ids = {};
const pick = async (pattern, q, ...lead) => { const row = await one(q).catch((e) => console.log("pick", pattern, "failed:", e.message)); if (row) ids[pattern] = [...lead, row.v, ...(row.w ? [row.w] : [])]; };
await pick("/buyer-portal/contract/esign/[id]", sql`select id as v from esign_envelopes where organization_id = ${org} and lower(signer_email) = ${fx.personas.buyer.email} and subject_type = 'contract_group' and status in ('sent','viewed','signed') limit 1`);
await pick("/investor-portal/esign/[id]", sql`select id as v from esign_envelopes where investor_id = ${investor.id} and status in ('sent','viewed','signed') limit 1`);
await pick("/dashboard/digests/[id]", sql`select id as v from notifications where user_id = ${fx.personas.admin.appUserId} limit 1`);
await pick("/development-os/agent-digests/[id]", sql`select id as v from notifications where user_id = ${fx.personas.admin.appUserId} limit 1`);
await pick("/development-os/projects/[slug]/boq/[lineId]", sql`select p.slug as v, i.id as w from boq_items i join boq_sections s on s.id = i.section_id
  join boq_documents d on d.id = s.boq_document_id join projects p on p.id = d.project_id where i.organization_id = ${org} and p.organization_id = ${org} limit 1`);
await pick("/stay/[token]/services/orders/[id]", sql`select f.id as v from guest_service_fulfilments f join guest_service_orders o on o.id = f.order_id where o.guest_stay_token_id = ${booking.token_id} limit 1`, fx.tokens.stay);
writeFileSync(path.join(OUT, "fixtures.json"), JSON.stringify({ ...fx, ids }, null, 1));
console.log("persona ids:", Object.keys(ids).length);
await sql.end();

// The owner's weekly summary on a THROWAWAY local Postgres: the money equals the monthly
// statement, each channel is sent once, an unknown outcome waits for a person.
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

const { weeklyContent } = await import("../../src/features/owner-weekly/figures");
const { sendWeeklyForOrg, retryWeekly, listWeeklySends } = await import("../../src/features/owner-weekly/send");
const actions = await import("../../src/features/owner-weekly/actions");
const prefs = await import("../../src/features/owner-portal/weekly-prefs");
const toolActions = await import("../../src/features/workspace/tool-actions");
const { generateOwnerStatement } = await import("../../src/features/finance/statement-generator");
const { resolveOrCreatePeriod } = await import("../../src/features/finance/statement-generation");
const { requireDb } = await import("../../src/lib/db/client");

const A = await makeOrg("OWA", "management");
const B = await makeOrg("OWB", "management");
const C = await makeOrg("OWC", "management", ["property_manager"]);
await sql`update app_users set organization_id = ${A.orgId} where id = ${C.userId}`;
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const villa = async (org: string, code: string) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${code + "p" + tag}, ${code}, 'Uluwatu') returning id`;
  const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${code}, 2, 'ready') returning id`;
  return v.id as string;
};
const owner = async (org: string, name: string, villaId: string, share: number, email: string | null, phone: string | null) => {
  const [o] = await sql`insert into owners (organization_id, display_name, email, phone, commission_pct) values (${org}, ${name}, ${email}, ${phone}, 0.175) returning id`;
  await sql`insert into ownership_shares (organization_id, owner_id, villa_id, share_percent, starts_on) values (${org}, ${o.id}, ${villaId}, ${share}, '2026-01-01')`;
  return o.id as string;
};
const booking = async (org: string, villaId: string, from: string, to: string, gross: string, status = "confirmed") => {
  const nights = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount, channel_fee_amount)
            values (${org}, ${villaId}, ${"BK" + Math.random().toString(36).slice(2, 10)}, ${status}, ${from}, ${to}, ${nights}, 'IDR', ${gross}, '1234.57')`;
};
const expense = async (villaId: string, date: string, minor: number) => {
  await sql`insert into expense_lines (villa_id, expense_type, description, amount_minor, currency, expense_date) values (${villaId}, 'repair', 'Pump', ${minor}, 'IDR', ${date})`;
};

const v1 = await villa(A.orgId, "OWSEA"), v2 = await villa(A.orgId, "OWRICE"), vB = await villa(B.orgId, "OWB1");
const o1 = await owner(A.orgId, "Anna", v1, 33.33, "anna@example.test", "+62 811 000 111");
const o2 = await owner(A.orgId, "Bram", v2, 100, null, null);
const oB = await owner(B.orgId, "Foreign", vB, 100, "f@example.test", null);
await booking(A.orgId, v1, "2026-09-02", "2026-09-05", "10000001.01");
await booking(A.orgId, v1, "2026-09-16", "2026-09-18", "7333333.33");
await booking(A.orgId, v1, "2026-09-29", "2026-10-03", "9999999.99");
await booking(A.orgId, v1, "2026-10-03", "2026-10-04", "1111111.11", "checked_out");
await booking(A.orgId, v1, "2026-10-21", "2026-10-25", "5555555.55");
await booking(A.orgId, v1, "2026-10-08", "2026-10-11", "2000000.00");
await booking(A.orgId, v1, "2026-10-12", "2026-10-13", "900000.00", "cancelled");
await sql`insert into booking_guests (booking_id, organization_id, full_name, phone, role, is_lead_booker)
          select id, organization_id, 'Secret Guest', '+62 800 999', 'lead', true from bookings where villa_id = ${v1}`;
await booking(B.orgId, vB, "2026-09-29", "2026-10-02", "5000000.00");
await expense(v1, "2026-09-30", 12345601);
await expense(v1, "2026-10-02", 777);

// ---- 1. the weekly money adds up to the monthly statement
const weeks = ["2026-08-31", "2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"];
let gross = 0n, net = 0n;
for (const w of weeks) {
  const c = await weeklyContent(A.orgId, o1, w, "2026-11-02");
  for (const m of c.money) (gross += BigInt(m.grossMinor)), (net += BigInt(m.netMinor));
}
loginAs(A);
const db = requireDb();
let statementGross = 0n, statementNet = 0n;
for (const month of ["2026-09-01", "2026-10-01"]) {
  const periodId = await resolveOrCreatePeriod(db, A.orgId, month);
  const res = await generateOwnerStatement({ organizationId: A.orgId, ownerId: o1, villaId: v1, periodId });
  if (!res.ok) throw new Error(res.reason);
  const [s] = await sql`select gross_revenue_minor::text as g, net_payout_minor::text as n from owner_statements where id = ${res.statementId}`;
  statementGross += BigInt(s.g);
  statementNet += BigInt(s.n);
}
check("1 the weeks of two months add up to the two statements", gross === statementGross && net === statementNet && gross > 0n, `${gross}/${statementGross} ${net}/${statementNet}`);
const cross = await weeklyContent(A.orgId, o1, "2026-09-28", "2026-10-05");
check("1 the week across the month end has money and clipped nights", BigInt(cross.money[0].grossMinor) > 0n && cross.nights === 5 && cross.availableNights === 7, JSON.stringify(cross));
check("1 next arrivals are dates and villas, no guest", cross.arrivals.length === 1 && cross.arrivals[0].checkIn === "2026-10-08" && !JSON.stringify(cross).includes("Secret"), JSON.stringify(cross.arrivals));
const [{ n: stored }] = await sql`select count(*)::int as n from owner_statements where owner_id = ${o1}`;
check("1 computing a week writes no statement", stored === 2, String(stored));

// ---- 2. sending
const mails: Array<{ to: string; text: string }> = [];
const phones: string[] = [];
const senders = {
  email: async (to: string, m: { text: string }) => (mails.push({ to, text: m.text }), { ok: true }),
  whatsapp: async (_o: string, m: { to: string }) => (phones.push(m.to), { status: "sent" as const }),
};
const today = "2026-10-05";
const off = await sendWeeklyForOrg(A.orgId, { today, senders });
check("2 switched off: nothing is prepared or sent", off.owners === 0 && mails.length === 0 && (await listWeeklySends(A.orgId)).length === 0);
check("2 the owner has no setting to see while it is off", (await prefs.getOwnerWeeklyPrefs()) === null);
await toolActions.setWorkToolAction({ tool: "ownerWeekly", on: true });

const [r1, r2] = await Promise.all([sendWeeklyForOrg(A.orgId, { today, senders }), sendWeeklyForOrg(A.orgId, { today, senders })]);
await sendWeeklyForOrg(A.orgId, { today, senders });
const rows = await listWeeklySends(A.orgId);
check("2 parallel and repeated runs send each owner once", r1.owners + r2.owners === 2 && mails.length === 1 && rows.length === 2, JSON.stringify({ r1, r2, mails: mails.length, rows: rows.length }));
const anna = rows.find((r) => r.owner === "Anna")!, bram = rows.find((r) => r.owner === "Bram")!;
check("2 without an approved template WhatsApp is off and says why", anna.email === "sent" && anna.whatsapp === "off" && /template/.test(anna.reasons ?? "") && phones.length === 0, JSON.stringify(anna));
check("2 no address and no number: both off with reasons", bram.email === "off" && bram.whatsapp === "off" && /email address/.test(bram.reasons ?? "") && /phone/.test(bram.reasons ?? ""), JSON.stringify(bram));
check("2 the message has no guest and no other company", !mails[0].text.includes("Secret") && !rows.some((r) => r.owner === "Foreign"));

await sql`insert into message_templates (organization_id, code, name, supported_channels, status, whatsapp_template_name, whatsapp_template_status)
          values (${A.orgId}, 'owner_weekly_summary_en', 'Weekly', '{whatsapp}', 'active', 'HX123', 'approved')`;
const next = "2026-10-12";
const boom = { ...senders, whatsapp: async () => Promise.reject(new Error("socket closed")) };
await sendWeeklyForOrg(A.orgId, { today: next, senders: boom });
const unknown = (await listWeeklySends(A.orgId)).find((r) => r.owner === "Anna" && r.weekStart === "2026-10-05")!;
check("3 an unknown outcome is marked for a person", unknown.email === "sent" && unknown.whatsapp === "failed" && /cannot tell/.test(unknown.reasons ?? ""), JSON.stringify(unknown));
await sendWeeklyForOrg(A.orgId, { today: next, senders });
check("3 and the job does not repeat it", phones.length === 0);
const [t1, t2] = await Promise.all([retryWeekly(A.orgId, unknown.id, "whatsapp", senders), retryWeekly(A.orgId, unknown.id, "whatsapp", senders)]);
check("3 a person can send it again, once", phones.length === 1 && [t1, t2].filter((r) => r.ok).length === 1, JSON.stringify([t1, t2]));
const after = (await listWeeklySends(A.orgId)).find((r) => r.id === unknown.id)!;
check("3 the old reason goes, nothing stale is left", after.whatsapp === "sent" && !/cannot tell/.test(after.reasons ?? ""), JSON.stringify(after));
check("3 another company cannot", !(await retryWeekly(B.orgId, unknown.id, "email", senders)).ok);

await sql`update owner_weekly_summaries set email_status = 'pending', whatsapp_status = 'pending', created_at = now() - interval '1 hour', sent_at = null where owner_id = ${o2} and week_start = '2026-10-05'`;
const before = mails.length;
await sendWeeklyForOrg(A.orgId, { today: next, senders });
const stuck = (await listWeeklySends(A.orgId)).find((r) => r.owner === "Bram" && r.weekStart === "2026-10-05")!;
check("3 a run that died mid-send is left to a person", stuck.email === "failed" && stuck.whatsapp === "failed" && mails.length === before, JSON.stringify(stuck));

// ---- 4. permissions and the switches
loginAs(C);
const d1 = await act(() => actions.setOwnerWeeklyAction({ ownerId: o1, on: false }));
const d2 = await act(() => actions.retryOwnerWeeklyAction({ summaryId: stuck.id, channel: "email" }));
check("4 a property manager cannot change or resend", !d1.result?.ok && !d2.result?.ok, JSON.stringify([d1, d2]));
loginAs(B);
check("4 another company cannot switch our owner off", !(await actions.setOwnerWeeklyAction({ ownerId: o1, on: false })).ok);
loginAs(A);
check("4 staff turn one owner off", (await actions.setOwnerWeeklyAction({ ownerId: o1, on: false })).ok);
const count = mails.length;
await sendWeeklyForOrg(A.orgId, { today: "2026-10-19", senders });
check("4 an owner who is off gets nothing", mails.length === count);

const ownerUser = await makeOrg("OWU", "management", ["investor_owner"]);
await sql`update app_users set organization_id = ${A.orgId} where id = ${ownerUser.userId}`;
await sql`insert into app_users_owners (app_user_id, owner_id, grant_type, status) values (${ownerUser.userId}, ${o1}, 'owner_portal', 'active')`;
loginAs(ownerUser);
const seen = await prefs.getOwnerWeeklyPrefs();
check("5 the owner sees their setting", seen?.on === false && seen.language === "en", JSON.stringify(seen));
const saved = await act(() => prefs.updateOwnerWeeklyPrefsAction({ on: true, language: "ru" }));
check("5 the owner turns it on in Russian", !!saved.result?.ok, JSON.stringify(saved));
check("5 only the three languages", !(await act(() => prefs.updateOwnerWeeklyPrefsAction({ on: true, language: "de" }))).result?.ok);
await sendWeeklyForOrg(A.orgId, { today: "2026-10-26", senders });
check("5 the next summary is in Russian", /Здравствуйте/.test(mails.at(-1)!.text), mails.at(-1)!.text.slice(0, 40));
check("5 nothing of company B was touched", (await listWeeklySends(B.orgId)).length === 0 && !!oB);

await done();

// Stay taxes and guest registration: off by default, on after a confirmation, then
// calculation, export and retention. The rates here are test arithmetic only.
import { sql, tag, check, done, makeOrg, loginAs, act } from "./_harness/world.mts";

const tax = await import("../../src/features/stay-tax/actions");
const read = await import("../../src/features/stay-tax/stay-tax");
const tools = await import("../../src/features/workspace/tool-actions");
const taxCsv = await import("../../src/app/(dashboard)/dashboard/finance/taxes/stay/export/route");
const guestCsv = await import("../../src/app/(dashboard)/dashboard/front-office/registration/export/route");
const { runIdentityRetentionForOrg } = await import("../../src/lib/identity-docs/core");
const { getDb } = await import("../../src/lib/db/client");
const { NextRequest } = await import("next/server");

const A = await makeOrg("TAX", "management");
const B = await makeOrg("TAXB", "management");
const member = async (label: string, role: string) => {
  const w = await makeOrg(label, "management", [role]);
  await sql`update app_users set organization_id = ${A.orgId} where id = ${w.userId}`;
  return w;
};
const cleaner = await member("TAXC", "housekeeper");
const owner = await member("TAXO", "investor_owner");
const concierge = await member("TAXG", "concierge");
const money = await member("TAXF", "accountant");
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
async function villa(org: string, code: string) {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${code + tag}, 'P', 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, slug, unit_code, name, asset_type_id) values (${p.id}, ${code + tag}, ${code + tag}, 'V', (select id from asset_types limit 1)) returning id`;
  return v.id as string;
}
const v1 = await villa(A.orgId, "TV");
const foreign = await villa(B.orgId, "TW");
async function booking(code: string, from: string, to: string, gross: string, status = "confirmed") {
  const [b] = await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, adults, children, currency, gross_amount, cleaning_fee_amount)
    values (${A.orgId}, ${v1}, ${code + tag}, ${status}, ${from}, ${to}, ${(Date.parse(to) - Date.parse(from)) / 86400000}, 2, 0, 'IDR', ${gross}, 500) returning id`;
  return b.id as string;
}
const b1 = await booking("B1", "2027-03-01", "2027-03-04", "1000000.05");
await booking("B2", "2027-03-30", "2027-04-02", "2000000.00"); // April by check-out
await booking("B3", "2027-03-10", "2027-03-12", "999.00", "cancelled");
const totalsBefore = String((await sql`select sum(gross_amount)::text as s from bookings where organization_id = ${A.orgId}`)[0].s);

const rule = { name: "Test levy", calc: "percent" as const, percent: "10", amount: "", currency: "" as const, base: "accommodation" as const, included: "no" as const, countChildren: true, validFrom: "2027-01-01", validTo: "", villaIds: [] as string[] };
const guest = { bookingId: b1, isPrimary: true, kind: "adult" as const, fullName: "=Ann Guest", nationality: "Testland", idType: "passport" as const, idNumber: "X 1234567", useScannedNumber: false, dateOfBirth: "1990-05-01", arrivalDate: "2027-03-01", departureDate: "2027-03-04" };
const get = (route: typeof taxCsv.GET, query: string) => route(new NextRequest(`http://x/e?${query}`));

// ── off ──
loginAs(A);
check("off: no tax can be added", !(await tax.saveStayTaxRuleAction(rule)).ok);
check("off: no guest can be saved", !(await tax.saveGuestRegistrationAction(guest)).ok);
check("off: no export", (await get(taxCsv.GET, "month=2027-03")).status === 404 && (await get(guestCsv.GET, "from=2027-03-01&to=2027-03-31")).status === 404);
check("off: the general switch cannot turn it on", !(await tools.setWorkToolAction({ tool: "stayTax", on: true })).ok);
check("on needs the tick and the name", !(await tax.setStayTaxSwitchAction({ on: true, confirmed: false, name: "Adv", date: "2026-01-01" })).ok && !(await tax.setStayTaxSwitchAction({ on: true, confirmed: true, name: "", date: "2026-01-01" })).ok);
loginAs(concierge);
check("a concierge cannot switch it on", !!(await act(() => tax.setStayTaxSwitchAction({ on: true, confirmed: true, name: "Adviser", date: "2026-01-01" }))).error);
loginAs(A);
check("switched on", (await tax.setStayTaxSwitchAction({ on: true, confirmed: true, name: "Test Adviser", date: "2026-01-01" })).ok);
check("who confirmed is stored and audited", (await read.stayTaxSettings(A.orgId)).confirmedByName === "Test Adviser" && (await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and action = 'stay_tax.switch'`)[0].n === 1);

// ── calculation ──
let m = (await read.stayTaxMonth(A.orgId, "2027-03"))!;
check("empty set-up calculates nothing", m.rules.length === 0 && m.totals.length === 0 && m.villas[0].stays === 1);
check("another company's villa is refused", !(await tax.saveStayTaxRuleAction({ ...rule, villaIds: [foreign] })).ok);
check("tax added", (await tax.saveStayTaxRuleAction(rule)).ok);
check("fixed tax added", (await tax.saveStayTaxRuleAction({ ...rule, name: "Night fee", calc: "per_person_night", percent: "", amount: "150.50", currency: "IDR" })).ok);
m = (await read.stayTaxMonth(A.orgId, "2027-03"))!;
const t = (name: string) => m.totals.find((x) => x.name === name)!.taxMinor;
check("exact amounts, cancelled and next month left out", t("Test levy") === 10000001n && t("Night fee") === 15050n * 2n * 3n, `${t("Test levy")} ${t("Night fee")}`);
await tax.saveStayTaxSettingsAction({ periodBy: "check_in", requiredFields: ["idNumber", "dateOfBirth"] });
check("month by check-in takes the other stay", (await read.stayTaxMonth(A.orgId, "2027-03"))!.villas[0].stays === 2);
const csv = await (await get(taxCsv.GET, "month=2027-03&detail=booking")).text();
check("csv has both taxes per booking", csv.split("\r\n").length === 5 && csv.includes("100000.01"), csv);
check("another company has its own empty report", (await read.stayTaxMonth(B.orgId, "2027-03"))!.villas.length === 0);
check("booking totals untouched", String((await sql`select sum(gross_amount)::text as s from bookings where organization_id = ${A.orgId}`)[0].s) === totalsBefore);

// ── registration ──
loginAs(concierge);
check("guest saved", (await tax.saveGuestRegistrationAction(guest)).ok);
const [row] = await sql`select * from booking_guests where booking_id = ${b1}`;
check("number stored encrypted, last four apart", row.id_last4 === "4567" && !!row.id_number_encrypted && !row.id_number_encrypted.includes("1234567"));
check("blank number keeps the stored one", (await tax.saveGuestRegistrationAction({ ...guest, guestId: row.id, idNumber: "" })).ok && (await sql`select id_number_encrypted from booking_guests where id = ${row.id}`)[0].id_number_encrypted === row.id_number_encrypted);
check("the number is not in the audit", (await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and (coalesce(after::text, '') || coalesce(metadata::text, '')) like '%1234567%'`)[0].n === 0);
const view = (await read.registrationOfBooking(A.orgId, b1))!;
check("the page data has no number", !JSON.stringify(view).includes("1234567"));
check("another company sees no booking", (await read.registrationOfBooking(B.orgId, b1)) === null);
const file = await (await get(guestCsv.GET, "from=2027-03-01&to=2027-03-31")).text();
check("export has the number and defuses a formula", file.includes("X1234567") && file.includes("'=Ann Guest"), file);
check("export is audited", (await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and action = 'guest_registration.export'`)[0].n === 1);
for (const [who, w] of [["cleaner", cleaner], ["owner", owner], ["accountant", money]] as const) {
  loginAs(w);
  check(`${who}: no export, no save`, (await get(guestCsv.GET, "from=2027-03-01&to=2027-03-31")).status === 403 && !!(await act(() => tax.saveGuestRegistrationAction(guest))).error);
}
loginAs(B);
await tax.setStayTaxSwitchAction({ on: true, confirmed: true, name: "Other", date: "2026-01-01" });
check("another company cannot write into this booking", !(await tax.saveGuestRegistrationAction({ ...guest, guestId: row.id })).ok);

// ── retention ──
const nothing = { configured: false, remove: async () => ({ ok: true }) } as never;
await runIdentityRetentionForOrg(getDb()!, A.orgId, new Date("2027-03-20T00:00:00Z"), nothing);
check("kept inside the retention window", !!(await sql`select id_number_encrypted from booking_guests where id = ${row.id}`)[0].id_number_encrypted);
await runIdentityRetentionForOrg(getDb()!, A.orgId, new Date("2027-05-01T00:00:00Z"), nothing);
const [after] = await sql`select * from booking_guests where id = ${row.id}`;
check("number and birth date removed after it", after.id_number_encrypted === null && after.id_last4 === null && after.date_of_birth === null && after.full_name === "=Ann Guest");

loginAs(A);
check("switched off again", (await tax.setStayTaxSwitchAction({ on: false })).ok && (await get(guestCsv.GET, "from=2027-03-01&to=2027-03-31")).status === 404);
await done();

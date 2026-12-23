// Phase 4 #4 — damage report → finance bridge, run against a THROWAWAY local
// Postgres (the script refuses any other URL). Setup recipe: see
// scripts/integration/xendit-webhook.mts header (initdb on :54329 +
// drizzle-kit push), then apply drizzle/0192_damage_finance_links.sql.
// Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server scripts/integration/damage-finance.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { getDb } = await import("../../src/lib/db/client");
const { resolveDamageReportTx } = await import("../../src/features/operations/damage-finance");
const db = getDb()!;

await sql`set session_replication_role = replica`;
const tag = Math.random().toString(36).slice(2, 8);
const [org] = await sql`insert into organizations (organization_code, name, organization_type) values (${"D" + tag}, 'Test', 'partner_organization') returning id`;
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${org.id}, ${"p" + tag}, 'P', 'Bali') returning id`;
const [villa] = await sql`insert into villas (project_id, slug, unit_code, asset_type_id) values (${proj.id}, ${"v" + tag}, ${"V-" + tag}, ${crypto.randomUUID()}) returning id`;
const [bk] = await sql`insert into bookings (villa_id, organization_id, booking_code, check_in, check_out, nights, gross_amount) values (${villa.id}, ${org.id}, ${"BK-" + tag}, '2026-12-01', '2026-12-05', 4, 1000) returning id`;
await sql`set session_replication_role = origin`;

async function report(opts: { status: string; booking?: boolean; ownerChargeable?: boolean }) {
  const [r] = await sql`insert into damage_reports (villa_id, booking_id, title, status, currency, owner_chargeable)
    values (${villa.id}, ${opts.booking ? bk.id : null}, 'Broken lamp', ${opts.status}, 'USD', ${opts.ownerChargeable ?? true}) returning id`;
  return r.id as string;
}
const resolve = (id: string, status: string, cost?: number, postingDate = "2026-12-08") =>
  resolveDamageReportTx(db, {
    id, status, actualCostMinor: cost === undefined ? undefined : BigInt(cost),
    organizationId: org.id, actorUserId: null, postingDate,
  });
const row = async (id: string) => (await sql`select * from damage_reports where id=${id}`)[0];
const expenses = (id: string) => sql`select e.* from expense_lines e join damage_reports d on d.expense_line_id = e.id where d.id=${id}`;
let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, extra); if (!ok) fails++; };

// A — repaired with a cost → one owner-borne expense on the villa, linked.
const a = await report({ status: "open" });
const rA = await resolve(a, "repaired", 12550);
const [eA] = await expenses(a);
check("A repaired → expense posted", rA.ok && !!eA && eA.amount_minor === "12550" && eA.cost_bearer === "owner" && eA.owner_chargeable === true && eA.villa_id === villa.id && eA.project_id === proj.id && eA.expense_type === "damage_repair", JSON.stringify(eA ? { amt: eA.amount_minor, bearer: eA.cost_bearer } : null));

// B — repaired → charged on a booking with a new amount: expense UPDATED (not a 2nd row),
// recovery revenue + folio line created.
const b = await report({ status: "under_review", booking: true });
await resolve(b, "repaired", 10000);
const rB = await resolve(b, "charged", 15000);
const dB = await row(b);
const nExpB = (await sql`select count(*)::int n from expense_lines where description = 'Damage repair: Broken lamp' and id = ${dB.expense_line_id}`)[0].n;
const [eB] = await expenses(b);
const [rev] = await sql`select * from revenue_lines where id=${dB.recovery_revenue_line_id}`;
const [ch] = await sql`select * from booking_charges where id=${dB.booking_charge_id}`;
check("B charged → expense updated in place", rB.ok && nExpB === 1 && eB.amount_minor === "15000");
check("B charged → damage_recovery revenue", !!rev && rev.amount_minor === "15000" && rev.revenue_type === "damage_recovery" && rev.source === "damage_report" && rev.source_reference === b && rev.booking_id === bk.id);
check("B charged → guest folio line", !!ch && ch.amount === "150.00" && ch.organization_id === org.id && ch.booking_id === bk.id);
check("B guest_chargeable set", dB.guest_chargeable === true);

// C — 6 concurrent "Mark charged" clicks. Same-status moves are idempotent by
// design (canTransition), so all 6 return ok — but the row lock serialises
// them and only the first posts: exactly one set of ledger rows.
const c = await report({ status: "approved", booking: true });
const results = await Promise.all(Array.from({ length: 6 }, () => resolve(c, "charged", 9900)));
const okCount = results.filter((r) => r.ok).length;
const revC = (await sql`select count(*)::int n from revenue_lines where source_reference=${c}`)[0].n;
const chC = (await sql`select count(*)::int n from booking_charges where booking_id=${bk.id} and amount = 99.00`)[0].n;
const dC = await row(c);
const expC = (await sql`select count(*)::int n from expense_lines where id = ${dC.expense_line_id}`)[0].n;
check("C concurrent: all clicks settle without error", okCount === 6, `ok=${okCount}`);
check("C concurrent: one revenue, one folio line, one expense", revC === 1 && chC === 1 && expC === 1, `rev=${revC} folio=${chC}`);

// D — not owner-chargeable → management bears it (never reduces owner payout).
const dd = await report({ status: "open", ownerChargeable: false });
await resolve(dd, "repaired", 5000);
const [eD] = await expenses(dd);
check("D management-borne expense", eD?.cost_bearer === "management" && eD?.owner_chargeable === false);

// E — closed statement period → refused, status NOT changed, nothing posted.
await sql`insert into statement_periods (organization_id, period_start, period_end, label, status) values (${org.id}, '2026-11-01', '2026-11-30', ${"Nov " + tag}, 'locked') on conflict do nothing`;
const e = await report({ status: "open" });
const rE = await resolve(e, "repaired", 7000, "2026-11-15");
const dE = await row(e);
check("E locked period → refused + rolled back", !rE.ok && dE.status === "open" && dE.expense_line_id === null && dE.actual_cost_minor === null, rE.ok ? "" : rE.error);

// F — waived / review moves post nothing; illegal jump refused.
const f = await report({ status: "open" });
await resolve(f, "under_review");
await resolve(f, "waived");
const dF = await row(f);
const rF = await resolve(f, "charged", 100);
check("F waived posts nothing; waived → charged refused", dF.expense_line_id === null && dF.recovery_revenue_line_id === null && !rF.ok);

await sql.end();
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);

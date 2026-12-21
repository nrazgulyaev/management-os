// Wave 9 E: cost-to-complete / AFC extensions + GL accounting export, on a
// THROWAWAY local Postgres (needs drizzle/0234 applied). Run per brief.
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("CtcA", "developer");
const B = await makeOrg("CtcB", "developer");

const s = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"ct" + tag}, 'Ctc Villas', 'Ubud') returning id`;
  const [pB] = await tx`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"ctb" + tag}, 'B', 'Ubud') returning id`;
  const cat = async (org: string, code: string) =>
    (await tx`insert into dev_cost_categories (organization_id, category_code, category_type, display_name) values (${org}, ${code + tag}, 'capex', ${code}) returning id`)[0].id as string;
  const c1 = await cat(A.orgId, "S1"), c2 = await cat(A.orgId, "S2"), c3 = await cat(A.orgId, "S3");
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p.id}, ${c1}, 10000000, '2026-01-01')`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p.id}, ${c2}, 5000000, '2026-01-01')`;
  await tx`insert into dev_budget_lines (organization_id, project_id, category_id, budgeted_amount_usd_minor, effective_from) values (${A.orgId}, ${p.id}, ${c3}, 2000000, '2026-01-01')`;
  // c2: commitment above budget (60k vs 50k budget) -> ETC = unclaimed
  await tx`insert into dev_commitments_ledger (organization_id, project_id, category_id, commitment_code, amount_usd_minor, amount_currency, amount_original_minor, fx_rate_at_commit, description, committed_date, status)
    values (${A.orgId}, ${p.id}, ${c2}, ${"CMX-" + tag}, 6000000, 'USD', 6000000, 1, 'sub', '2026-02-01', 'open')`;
  // c1: direct spend USD 3,000 (unlinked payment)
  await tx`insert into dev_transactions (organization_id, transaction_code, bank_account_id, direction, project_id, category_id, amount_minor, currency, amount_usd_minor, fx_rate_at_transaction, transaction_date, description)
    values (${A.orgId}, ${"TX-" + tag}, gen_random_uuid(), 'outflow', ${p.id}, ${c1}, 300000, 'USD', 300000, 1, '2026-03-01', 'direct')`;
  return { p: p.id as string, pB: pB.id as string, c1, c2, c3 };
}).catch((e) => { console.log("seed failed", e.message); throw e; });

const report = await import("../../src/lib/development/server/construction-money/cost-report");
const actions = await import("../../src/lib/development/server/construction-money/cost-report-actions");
const { getDb } = await import("../../src/lib/db/client");
const db = getDb()!;

loginAs(A);
let r = (await report.getProjectCostReport(db, A.orgId, s.p))!;
const row = (id: string) => r.rows.find((x) => x.categoryId === id)!;
check("P1 original budget / revised / actual per line", row(s.c1).originalBudgetUsd === 10000000n && row(s.c1).revisedBudgetUsd === 10000000n && row(s.c1).incurredUsd === 300000n);
check("P1 ETC default (c1) = revised - actual = 97,000.00; AFC = actual + ETC = revised", row(s.c1).costToCompleteUsd === 9700000n && row(s.c1).anticipatedFinalCostUsd === 10000000n && row(s.c1).varianceUsd === 0n);
check("P1 c2: committed > revised -> ETC = committed - actual = 60,000; AFC 60,000; overrun +10,000", row(s.c2).costToCompleteUsd === 6000000n && row(s.c2).anticipatedFinalCostUsd === 6000000n && row(s.c2).varianceUsd === 1000000n && row(s.c2).isOverrun);
check("P1 % complete c1 = 3.00%", row(s.c1).percentCompleteBps === 300n);
const sum = (k: "revisedBudgetUsd" | "incurredUsd" | "costToCompleteUsd" | "anticipatedFinalCostUsd" | "varianceUsd" | "committedUsd") => r.rows.reduce((a, x) => a + x[k], 0n);
check("P2 project totals reconcile to the sum of lines (revised/actual/committed/ETC/AFC/variance)",
  r.totals.revisedBudgetUsd === sum("revisedBudgetUsd") && r.totals.incurredUsd === sum("incurredUsd") && r.totals.committedUsd === sum("committedUsd") &&
  r.totals.costToCompleteUsd === sum("costToCompleteUsd") && r.totals.anticipatedFinalCostUsd === sum("anticipatedFinalCostUsd") && r.totals.varianceUsd === sum("varianceUsd"));
check("P2 AFC total = actual + ETC total", r.totals.anticipatedFinalCostUsd === r.totals.incurredUsd + r.totals.costToCompleteUsd);

// override + audit
const o1 = await act(() => actions.setCostToCompleteOverride({ projectId: s.p, categoryId: s.c3, amount: "5,000.00", note: "re-tendered, quote in" }));
check("P3 override accepted", (o1.result as { ok?: boolean })?.ok === true, JSON.stringify(o1));
r = (await report.getProjectCostReport(db, A.orgId, s.p))!;
check("P3 override replaces ETC, AFC = actual + override, who/when/note surfaced",
  row(s.c3).costToCompleteUsd === 500000n && row(s.c3).isOverridden && !!row(s.c3).overrideSetAt && row(s.c3).overrideNote === "re-tendered, quote in" && row(s.c3).anticipatedFinalCostUsd === 500000n);
const aud = await sql`select * from audit_events where organization_id = ${A.orgId} and action = 'cost_forecast.override_set' and entity_id = ${s.p}`;
check("P3 override audited (org-scoped audit event)", aud.length === 1);
check("P3 override without a note refused", (await act(() => actions.setCostToCompleteOverride({ projectId: s.p, categoryId: s.c3, amount: "1", note: "" }))).result && ((await act(() => actions.setCostToCompleteOverride({ projectId: s.p, categoryId: s.c3, amount: "1", note: "" })).then(x => x.result)) as { ok: boolean }).ok === false);
const csv = (await import("../../src/lib/development/construction-money/cost-control-pure")).costReportToCsv(r);
check("P3 CSV carries % complete + override metadata", csv.includes("% complete") && csv.includes("re-tendered"));

// cross-org on overrides
loginAs(B);
const x1 = await act(() => actions.setCostToCompleteOverride({ projectId: s.p, categoryId: s.c3, amount: "1.00", note: "attack attempt" }));
check("X1 B cannot override A's project", (x1.result as { ok?: boolean })?.ok !== true);
check("X1 B's report on A's project is null", (await report.getProjectCostReport(db, B.orgId, s.p)) === null);
const [ov] = await sql`select cost_to_complete_usd_minor::text v from dev_cost_forecast_overrides where project_id = ${s.p}`;
check("X1 A's override unchanged", ov.v === "500000");

// ============ GL export ============
const gx = await import("../../src/lib/development/accounting-export/gl-export");
const gxa = await import("../../src/lib/development/accounting-export/gl-export-actions");
const routeMod = await import("../../src/app/(development-app)/development-os/finance/general-ledger/export/download/route");
const mkCoa = async (org: string) => {
  const ids: Record<string, string> = {};
  for (const [code, name, type, nb] of [["1000", "Cash", "asset", "debit"], ["2000", "AP", "liability", "credit"], ["5000", "Opex", "expense", "debit"]]) {
    ids[code] = (await sql`insert into chart_of_accounts (organization_id, code, name, type, normal_balance) values (${org}, ${code}, ${name}, ${type}, ${nb}) returning id`)[0].id;
  }
  return ids;
};
await sql`set session_replication_role = replica`;
const coaA = await mkCoa(A.orgId);
const coaB = await mkCoa(B.orgId);
const je = async (org: string, coa: Record<string, string>, date: string, memo: string, amt: number, cur = "USD", status = "posted") => {
  const [e] = await sql`insert into journal_entries (organization_id, entry_date, currency, memo, status) values (${org}, ${date}, ${cur}, ${memo}, ${status}) returning id`;
  await sql`insert into journal_lines (organization_id, entry_id, account_id, debit_minor, credit_minor, currency, sort_order) values (${org}, ${e.id}, ${coa["5000"]}, ${amt}, 0, ${cur}, 0), (${org}, ${e.id}, ${coa["2000"]}, 0, ${amt}, ${cur}, 1)`;
  return e.id as string;
};
await je(A.orgId, coaA, "2026-03-10", "Bill March", 123456);
await je(A.orgId, coaA, "2026-03-20", "Bill 2", 50000);
await je(A.orgId, coaA, "2026-04-02", "April out of range", 999);
await je(A.orgId, coaA, "2026-03-11", "IDR entry", 1000000, "IDR");
await je(A.orgId, coaA, "2026-03-12", "voided", 777, "USD", "void");
await je(B.orgId, coaB, "2026-03-10", "B secret journal", 424242);
await sql`set session_replication_role = origin`;

loginAs(A);
const blocked = await gx.buildExport(db, A.orgId, { system: "xero", from: "2026-03-01", to: "2026-03-31", currency: "USD" });
check("G1 unmapped accounts block export and are listed", !blocked.ok && blocked.reason === "unmapped" && blocked.unmapped.map((a) => a.code).join() === "2000,5000", JSON.stringify(blocked));
const resBlocked = await act(() => routeMod.GET(new Request("http://x/d?system=xero&from=2026-03-01&to=2026-03-31&currency=USD")));
check("G1 download route returns 422 with the list", (resBlocked.result as Response).status === 422 && (await (resBlocked.result as Response).text()).includes("2000 AP"));

check("G2 bad mapping code refused", !((await act(() => gxa.setAccountMapping({ system: "xero", accountCode: "5000", externalCode: "bad code!" }))).result as { ok: boolean }).ok);
check("G2 unknown account refused", !((await act(() => gxa.setAccountMapping({ system: "xero", accountCode: "9999", externalCode: "1" }))).result as { ok: boolean }).ok);
for (const [c, e] of [["2000", "800"], ["5000", "477"]]) {
  const m = await act(() => gxa.setAccountMapping({ system: "xero", accountCode: c, externalCode: e }));
  check(`G2 map ${c}`, (m.result as { ok: boolean })?.ok === true, JSON.stringify(m));
}
const aud2 = await sql`select count(*)::int n from audit_events where organization_id = ${A.orgId} and action = 'gl_export.mapping_set'`;
check("G2 mapping changes audited", aud2[0].n === 2);

const ok = await gx.buildExport(db, A.orgId, { system: "xero", from: "2026-03-01", to: "2026-03-31", currency: "USD" });
check("G3 export succeeds: only posted USD entries in range (2 journals)", ok.ok && ok.entryCount === 2);
if (ok.ok) {
  const lines = ok.csv.trim().split("\r\n").slice(1);
  check("G3 4 journal lines; no voided/IDR/out-of-range/other-org content", lines.length === 4 && !/April|voided|IDR entry|secret/.test(ok.csv));
  const byNarr = new Map<string, bigint>();
  for (const l of lines) {
    const m = /^(JE-[0-9A-F]{8}[^,]*),.*Tax Exempt,(-?\d+\.\d{2}),/.exec(l)!;
    byNarr.set(m[1], (byNarr.get(m[1]) ?? 0n) + BigInt(m[2].replace(".", "")));
  }
  check("G3 Xero amounts sum to zero per journal", byNarr.size === 2 && [...byNarr.values()].every((v) => v === 0n), JSON.stringify([...byNarr.entries()].map(([k, v]) => [k, v.toString()])));
  check("G3 uses external codes", ok.csv.includes(",477,") && ok.csv.includes(",800,") && !ok.csv.includes(",5000,"));
  check("G3 amounts = ledger totals (1,234.56 + 500.00)", ok.csv.includes("1234.56") && ok.csv.includes("-1234.56") && ok.csv.includes("500.00"));
}
const j0 = await gx.buildExport(db, A.orgId, { system: "jurnal", from: "2026-03-01", to: "2026-03-31", currency: "USD" });
check("G4 mappings are per system: jurnal still blocked", !j0.ok && j0.reason === "unmapped");
for (const [c, e] of [["2000", "2-1000"], ["5000", "6-1000"]]) await act(() => gxa.setAccountMapping({ system: "jurnal", accountCode: c, externalCode: e, externalName: "Nm" }));
const j1 = await gx.buildExport(db, A.orgId, { system: "jurnal", from: "2026-03-01", to: "2026-03-31", currency: "USD" });
if (j1.ok) {
  const rows = j1.csv.trim().split("\r\n").slice(1).map((l) => l.split(","));
  const d = rows.reduce((a, c) => a + BigInt(c[5].replace(".", "")), 0n), c = rows.reduce((a, x) => a + BigInt(x[6].replace(".", "")), 0n);
  check("G4 jurnal debits = credits across export", j1.ok && d === c && d === 173456n, `${d} ${c}`);
} else check("G4 jurnal export", false);
const idr = await gx.buildExport(db, A.orgId, { system: "xero", from: "2026-03-01", to: "2026-03-31", currency: "IDR" });
check("G5 currency filter: IDR file contains the IDR entry only", idr.ok && idr.entryCount === 1);
check("G5 empty range -> no_entries", (await gx.buildExport(db, A.orgId, { system: "xero", from: "2020-01-01", to: "2020-01-31", currency: "USD" })).ok === false);

// cross-org
loginAs(B);
const bx = await gx.buildExport(db, B.orgId, { system: "xero", from: "2026-03-01", to: "2026-03-31", currency: "USD" });
check("X2 B export sees only B's journal and none of A's mappings (blocked, B accounts unmapped)", !bx.ok && bx.reason === "unmapped");
const bAttack = await act(() => gxa.setAccountMapping({ system: "xero", accountCode: "5000", externalCode: "BBB" }));
const aMap = await sql`select external_code from gl_export_account_mappings where organization_id = ${A.orgId} and system = 'xero' and account_code = '5000'`;
check("X2 B's mapping write touches only B's row; A's mapping unchanged", aMap[0].external_code === "477" && (bAttack.result as { ok: boolean }).ok === true);
await act(() => gxa.setAccountMapping({ system: "xero", accountCode: "2000", externalCode: "B800" }));
const bx2 = await gx.buildExport(db, B.orgId, { system: "xero", from: "2026-03-01", to: "2026-03-31", currency: "USD" });
check("X2 B's export contains only B's journal (4.24 USD)", bx2.ok && bx2.csv.includes("4242.42") && !bx2.csv.includes("1234.56"));
const bRes = await act(() => routeMod.GET(new Request("http://x/d?system=xero&from=2026-03-01&to=2026-03-31&currency=USD")));
check("X2 route as B never leaks A's data", !(await (bRes.result as Response).text()).includes("1234.56"));

await done();

// Phase 4 #4 — construction spend → GL, against a THROWAWAY local Postgres
// (refuses any other URL). Needs migrations 0193 + 0194 applied locally. Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server scripts/integration/construction-gl.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { getDb } = await import("../../src/lib/db/client");
const vb = await import("../../src/lib/development/server/invoices/vendor-bills");
const gl = await import("../../src/lib/development/server/general-ledger/construction-gl");
const core = await import("../../src/lib/development/server/transaction-core");
const { getTrialBalance } = await import("../../src/lib/development/server/general-ledger/trial-balance");
const { STANDARD_COA } = await import("../../src/lib/development/server/general-ledger/chart-of-accounts");
const db = getDb()!;

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, extra); if (!ok) fails++; };
const tag = Math.random().toString(36).slice(2, 8);

async function mkOrg(code: string, withCoa: boolean) {
  const [org] = await sql`insert into organizations (organization_code, name, organization_type) values (${code + tag}, 'Dev', 'developer_client') returning id`;
  if (withCoa) {
    for (const a of STANDARD_COA) {
      await sql`insert into chart_of_accounts (organization_id, code, name, type, normal_balance) values (${org.id}, ${a.code}, ${a.name}, ${a.type}, ${a.normalBalance})`;
    }
  }
  return org.id as string;
}

await sql`set session_replication_role = replica`;
const org = await mkOrg("GL", true);
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${"p" + tag}, 'P', 'Bali') returning id`;
const [capex] = await sql`insert into dev_cost_categories (organization_id, category_code, display_name, category_type) values (${org}, ${"CX-" + tag}, 'Structure', 'capex') returning id`;
const [opex] = await sql`insert into dev_cost_categories (organization_id, category_code, display_name, category_type) values (${org}, ${"OX-" + tag}, 'Site office', 'opex') returning id`;
const [vendor] = await sql`insert into vendors (organization_id, vendor_code, legal_name, vendor_type) values (${org}, ${"V" + tag}, 'PT Beton', 'material_supplier') returning id`;
// FX snapshots are one per date DB-wide: use dates no other script touches, upsert the rate.
await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${org}, '2030-11-01', 16000) on conflict (snapshot_date) do update set rate_idr = 16000`;
await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${org}, '2030-12-01', 16500) on conflict (snapshot_date) do update set rate_idr = 16500`;
await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${org}, '2031-01-01', 16500) on conflict (snapshot_date) do update set rate_idr = 16500`;
const [bank] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency, current_balance_minor, current_balance_usd_minor) values (${org}, ${"BI" + tag}, 'Ops IDR', 'bank', 'IDR', 100000000000, 6250000) returning id`;
const [bankUsd] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency, current_balance_minor, current_balance_usd_minor) values (${org}, ${"BU" + tag}, 'Ops USD', 'bank', 'USD', 10000000, 10000000) returning id`;
// Bill 1: Rp 10,000,000 (7m capex + 3m opex) + Rp 1,100,000 VAT, issued 2026-11-05
const [b1] = await sql`insert into dev_invoices (organization_id, invoice_number, invoice_type, vendor_id, project_id, issue_date, due_date, subtotal_minor, tax_total_minor, total_minor, currency, status)
  values (${org}, ${"B1-" + tag}, 'payable', ${vendor.id}, ${proj.id}, '2030-11-05', '2030-12-05', 1000000000, 110000000, 1110000000, 'IDR', 'issued') returning id`;
await sql`insert into dev_invoice_lines (organization_id, invoice_id, line_number, description, quantity, unit_price_minor, cost_category_id) values
  (${org}, ${b1.id}, 1, 'Concrete', 1, 700000000, ${capex.id}), (${org}, ${b1.id}, 2, 'Site office', 1, 300000000, ${opex.id})`;
// Legacy bill: paid on the bill only (no bank row) — USD 500
const [b2] = await sql`insert into dev_invoices (organization_id, invoice_number, invoice_type, vendor_id, project_id, issue_date, due_date, subtotal_minor, total_minor, paid_minor, currency, status)
  values (${org}, ${"B2-" + tag}, 'payable', ${vendor.id}, ${proj.id}, '2026-10-01', '2026-10-31', 50000, 50000, 50000, 'USD', 'paid') returning id`;
await sql`set session_replication_role = origin`;

const entries = async (o = org) => (await sql`select count(*)::int n from journal_entries where organization_id=${o}`)[0].n as number;
const acct = async (code: string) => {
  const [r] = await sql`select coalesce(sum(l.debit_minor),0)::text d, coalesce(sum(l.credit_minor),0)::text c from journal_lines l join chart_of_accounts a on a.id=l.account_id where l.organization_id=${org} and a.code=${code}`;
  return BigInt(r.d) - BigInt(r.c);
};

// A — pay half of bill 1 at a weaker rupiah (16,500): bill accrues at 16,000, payment clears AP, FX gain.
const rA = await db.transaction((tx) => vb.payInvoiceInTx(tx, org, { invoiceId: b1.id, amountMinor: BigInt(555000000), bankAccountId: bank.id, paymentDate: "2030-12-02" }));
const [linked] = await sql`select related_invoice_id from dev_transactions where transaction_code=${rA.transactionCode}`;
check("A payment row linked to the bill", linked.related_invoice_id === b1.id);
check("A bill accrued: WIP 437.50 / Opex 187.50 / VAT 68.75 / AP 693.75",
  (await acct("1500")) === BigInt(43750) && (await acct("5000")) === BigInt(18750) && (await acct("1400")) === BigInt(6875));
// payment: AP portion 346.88 (half of 693.75), cash = 5,550,000/16,500 = 336.36 → FX gain 10.52
check("A AP after half payment = 346.87 credit", (await acct("2000")) === BigInt(-34687), String(await acct("2000")));
check("A cash credited 336.36", (await acct("1000")) === BigInt(-33636), String(await acct("1000")));
check("A FX gain 10.52 to 5900", (await acct("5900")) === BigInt(-1052), String(await acct("5900")));

// B — manual capex bank row posts Dr 1500 / Cr 1000 in the same tx.
const before = await entries();
const t = await db.transaction(async (tx) => {
  const r = await core.recordTransactionInTx(tx, org, { bankAccountId: bankUsd.id, direction: "outflow", categoryId: capex.id, projectId: proj.id, amountMinor: BigInt(20000), currency: "USD", fxRateAtTransaction: "1", transactionDate: "2026-12-03", description: "Rebar" });
  if (await gl.orgGlReady(tx, org)) await gl.postTransactionToGl(tx, org, r.id);
  return r;
});
check("B manual capex row posted", (await entries()) === before + 1 && (await acct("1500")) === BigInt(43750 + 20000));

// C — a client can't link a transaction to another org's bill.
const other = await mkOrg("OT", false);
const [own] = await sql`insert into dev_invoices (organization_id, invoice_number, invoice_type, issue_date, due_date, subtotal_minor, total_minor, currency, status) values (${org}, ${"OWN-" + tag}, 'receivable', '2026-12-01', '2026-12-31', 1, 1, 'USD', 'issued') returning id`;
const rC = await db.transaction((tx) => core.recordTransactionInTx(tx, org, { bankAccountId: bankUsd.id, direction: "inflow", amountMinor: BigInt(1), currency: "USD", fxRateAtTransaction: "1", transactionDate: "2026-12-03", description: "x", relatedInvoiceId: own.id }).then(() => "ok"))
  .then((v) => v, (e: Error) => e.message);
check("C own-org bill link accepted", rC === "ok");
const [ob] = await sql`insert into dev_invoices (organization_id, invoice_number, invoice_type, issue_date, due_date, subtotal_minor, total_minor, currency) values (${other}, ${"OB-" + tag}, 'payable', '2026-12-01', '2026-12-31', 1, 1, 'USD') returning id`;
const rC2 = await db.transaction((tx) => core.recordTransactionInTx(tx, org, { bankAccountId: bankUsd.id, direction: "outflow", amountMinor: BigInt(1), currency: "USD", fxRateAtTransaction: "1", transactionDate: "2026-12-03", description: "x", relatedInvoiceId: ob.id }).then(() => "ok"))
  .then((v) => v, (e: Error) => e.message);
check("C foreign bill link refused", /Invoice not found/.test(rC2), rC2);

// D — reversal on delete: mirror entry, net zero, idempotent.
const n0 = await entries();
await db.transaction((tx) => gl.reverseGlEntry(tx, org, gl.TXN_SOURCE, t.id, "2026-12-04", "deleted"));
const again = await db.transaction((tx) => gl.reverseGlEntry(tx, org, gl.TXN_SOURCE, t.id, "2026-12-04", "deleted"));
check("D reversal nets the capex row out, once", (await entries()) === n0 + 1 && !again && (await acct("1500")) === BigInt(43750));

// E — backfill: legacy paid bill accrues + its unlinked paid amount moves AP → suspense; re-run is a no-op.
const r1 = await gl.postConstructionToGl(org);
const r2 = await gl.postConstructionToGl(org);
check("E backfill posted legacy bill + unlinked paid", r1.billsPosted === 1 && r1.unlinkedPaidPosted === 1, JSON.stringify(r1));
check("E re-run creates nothing", r2.billsPosted === 0 && r2.transactionsPosted === 0 && r2.unlinkedPaidPosted === 0, JSON.stringify(r2));
// 500.00 legacy paid + the uncategorised 0.01 inflow from C.
check("E suspense holds the 500.00 to reconcile (+0.01 uncategorised inflow)", (await acct("2900")) === BigInt(-50001), String(await acct("2900")));
const tb = await getTrialBalance(org);
check("E trial balance balanced", tb.balanced && tb.totalDebitMinor > BigInt(0), `${tb.totalDebitMinor} / ${tb.totalCreditMinor}`);
check("E AP = remaining half of bill 1 only", (await acct("2000")) === BigInt(-34687), String(await acct("2000")));

// F — org without a chart of accounts: payment still works, nothing posted.
await sql`set session_replication_role = replica`;
const [bk2] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency, current_balance_minor, current_balance_usd_minor) values (${other}, ${"BO" + tag}, 'Ops', 'bank', 'USD', 1000, 1000) returning id`;
await sql`set session_replication_role = origin`;
const rF = await db.transaction((tx) => vb.payInvoiceInTx(tx, other, { invoiceId: ob.id, amountMinor: BigInt(1), bankAccountId: bk2.id, paymentDate: "2026-12-05" }))
  .then(() => "ok", (e: Error) => e.message);
check("F no CoA → payment ok, GL skipped", rF === "ok" && (await entries(other)) === 0, rF);
const rF2 = await gl.postConstructionToGl(other);
check("F backfill explains missing CoA", /Chart of accounts not seeded/.test(rF2.error ?? ""));

await sql.end();
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);

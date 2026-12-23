// Phase 4 #4 — retention (holdback) on vendor bills, run against a THROWAWAY
// local Postgres (refuses any other URL). Needs migration 0193 applied to
// the local DB (drizzle-kit push picks up the schema). Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server scripts/integration/retention.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { getDb } = await import("../../src/lib/db/client");
const vb = await import("../../src/lib/development/server/invoices/vendor-bills");
const { getAgingReport } = await import("../../src/lib/development/server/general-ledger/aging");
const db = getDb()!;

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, extra); if (!ok) fails++; };
const tag = Math.random().toString(36).slice(2, 8);
const settle = <T,>(p: Promise<T>) => p.then((r) => ({ ok: true as const, r }), (e: Error) => ({ ok: false as const, error: e.message }));
const pay = (invoiceId: string, amount: number, o: { org?: string } = {}) =>
  settle(db.transaction((tx) => vb.payInvoiceInTx(tx, o.org ?? org.id, {
    invoiceId, amountMinor: BigInt(amount), bankAccountId: bank.id, paymentDate: "2026-12-08",
  })));
const release = (invoiceId: string, amount: number | null, note = "works accepted on site", o: { org?: string } = {}) =>
  settle(db.transaction((tx) => vb.releaseRetentionInTx(tx, o.org ?? org.id, {
    invoiceId, amountMinor: amount == null ? null : BigInt(amount), note, releasedBy: null,
  })));

await sql`set session_replication_role = replica`;
const [org] = await sql`insert into organizations (organization_code, name, organization_type) values (${"R" + tag}, 'Dev', 'developer_client') returning id`;
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${org.id}, ${"p" + tag}, 'P', 'Bali') returning id`;
const [vendor] = await sql`insert into vendors (organization_id, vendor_code, legal_name, vendor_type) values (${org.id}, ${"V" + tag}, 'CV Kontraktor', 'general_contractor') returning id`;
const [bank] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency, current_balance_minor, current_balance_usd_minor) values (${org.id}, ${"B" + tag}, 'Ops USD', 'bank', 'USD', 100000000, 100000000) returning id`;
// Bill: USD 10,000.00 subtotal + 1,100.00 tax; 5% retention of subtotal = 500.00
const [b] = await sql`insert into dev_invoices (organization_id, invoice_number, invoice_type, vendor_id, project_id, issue_date, due_date, subtotal_minor, tax_total_minor, total_minor, currency, status, retention_percent, retention_minor, retention_due_date)
  values (${org.id}, ${"RB-" + tag}, 'payable', ${vendor.id}, ${proj.id}, '2026-10-01', '2026-10-31', 1000000, 110000, 1110000, 'USD', 'issued', 5, 50000, '2027-06-30') returning id`;
await sql`set session_replication_role = origin`;
const inv = async () => (await sql`select paid_minor, status, retention_released_minor, internal_notes from dev_invoices where id=${b.id}`)[0];

// A — CHECK constraint: retention can't exceed the total / released can't exceed retention.
const badA = await settle(sql`update dev_invoices set retention_released_minor = 60000 where id=${b.id}`);
check("A DB refuses released > retention", !badA.ok);

// B — paying the full total is refused: 500.00 is held.
const rB = await pay(b.id, 1110000);
check("B full payment refused while retention held", !rB.ok && /held as retention/.test(rB.ok ? "" : rB.error), rB.ok ? "" : rB.error);

// C — paying up to the cap (total − retention) works; status partial_paid.
const rC = await pay(b.id, 1060000);
const c = await inv();
check("C pay up to cap", rC.ok && c.paid_minor === "1060000" && c.status === "partial_paid", rC.ok ? "" : rC.error);
const rC2 = await pay(b.id, 1);
check("C one cent more refused", !rC2.ok && /held as retention/.test(rC2.ok ? "" : rC2.error));

// D — aging: held retention is not due → bill not in AP aging.
const ag = await getAgingReport(org.id, "payable", "2026-12-08");
const inAging = ag.rows.some((r) => r.id === b.id);
check("D held retention excluded from AP aging", !inAging);

// E — release validation: short note, too much, foreign org.
const rE1 = await release(b.id, null, "ok");
check("E release needs a reason", !rE1.ok);
const rE2 = await release(b.id, 60000);
check("E cannot release more than held", !rE2.ok && /Only/.test(rE2.ok ? "" : rE2.error));
const [org2] = await sql`insert into organizations (organization_code, name, organization_type) values (${"S" + tag}, 'Other', 'developer_client') returning id`;
const rE3 = await release(b.id, null, "works accepted", { org: org2.id });
check("E foreign org cannot release", !rE3.ok && /not found/i.test(rE3.ok ? "" : rE3.error));

// F — partial release 200.00 → payable 200.00; concurrent full releases can't over-release.
const rF = await release(b.id, 20000);
check("F partial release", rF.ok && (await inv()).retention_released_minor === "20000");
const [r1, r2] = await Promise.all([release(b.id, null), release(b.id, null)]);
const f = await inv();
check("F concurrent full releases: one wins, never over-released",
  [r1, r2].filter((r) => r.ok).length === 1 && f.retention_released_minor === "50000", `released=${f.retention_released_minor}`);
const rF2 = await release(b.id, null);
check("F nothing left to release", !rF2.ok && /No retention/.test(rF2.ok ? "" : rF2.error));

// G — after release, the rest pays through the bank and the bill is paid.
const balBefore = BigInt((await sql`select current_balance_minor b from dev_bank_accounts where id=${bank.id}`)[0].b);
const rG = await pay(b.id, 50000);
const g = await inv();
const balAfter = BigInt((await sql`select current_balance_minor b from dev_bank_accounts where id=${bank.id}`)[0].b);
check("G released retention paid → bill paid, bank moved", rG.ok && g.status === "paid" && g.paid_minor === "1110000" && balBefore - balAfter === BigInt(50000), rG.ok ? "" : rG.error);
check("G release logged on the bill", /\[RETENTION RELEASED/.test(g.internal_notes ?? ""));

// H — a bill without retention is unaffected (pays in full).
const [b2] = await sql`insert into dev_invoices (organization_id, invoice_number, invoice_type, vendor_id, project_id, issue_date, due_date, subtotal_minor, total_minor, currency, status)
  values (${org.id}, ${"NB-" + tag}, 'payable', ${vendor.id}, ${proj.id}, '2026-12-01', '2026-12-31', 30000, 30000, 'USD', 'issued') returning id`;
const rH = await pay(b2.id, 30000);
check("H no-retention bill pays in full", rH.ok && rH.r.status === "paid");

await sql.end();
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);

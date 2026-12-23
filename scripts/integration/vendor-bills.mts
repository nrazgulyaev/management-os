// Phase 4 #4 — vendor bills: three-way match + transactional payment, run
// against a THROWAWAY local Postgres (refuses any other URL). Setup: see
// xendit-webhook.mts. Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server scripts/integration/vendor-bills.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { getDb } = await import("../../src/lib/db/client");
const vb = await import("../../src/lib/development/server/invoices/vendor-bills");
const db = getDb()!;

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, extra); if (!ok) fails++; };
const tag = Math.random().toString(36).slice(2, 8);
const pay = (invoiceId: string, amount: number, opts: { bank?: string; reason?: string; org?: string } = {}) =>
  db.transaction((tx) => vb.payInvoiceInTx(tx, opts.org ?? org.id, {
    invoiceId, amountMinor: BigInt(amount), bankAccountId: opts.bank ?? bankIdr.id,
    paymentDate: "2026-12-08", overrideReason: opts.reason ?? null,
  })).then((r) => ({ ok: true as const, r }), (e: Error) => ({ ok: false as const, error: e.message }));

await sql`set session_replication_role = replica`;
const [org] = await sql`insert into organizations (organization_code, name, organization_type) values (${"G" + tag}, 'Dev', 'developer_client') returning id`;
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${org.id}, ${"p" + tag}, 'P', 'Bali') returning id`;
const [cat] = await sql`insert into dev_cost_categories (organization_id, category_code, display_name, category_type) values (${org.id}, ${"STR-" + tag}, 'Structure', 'capex') returning id`;
const [vendor] = await sql`insert into vendors (organization_id, vendor_code, legal_name, vendor_type) values (${org.id}, ${"V" + tag}, 'PT Beton', 'material_supplier') returning id`;
await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${org.id}, '2026-12-01', 16000) on conflict do nothing`;
const [bankIdr] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency, current_balance_minor, current_balance_usd_minor) values (${org.id}, ${"BI" + tag}, 'Ops IDR', 'bank', 'IDR', 10000000000, 625000) returning id`;
const [bankUsd] = await sql`insert into dev_bank_accounts (organization_id, account_code, account_name, account_type, currency) values (${org.id}, ${"BU" + tag}, 'Ops USD', 'bank', 'USD') returning id`;
const [cmt] = await sql`insert into dev_commitments_ledger (organization_id, project_id, category_id, commitment_code, amount_usd_minor, amount_currency, amount_original_minor, fx_rate_at_commit, description, committed_date)
  values (${org.id}, ${proj.id}, ${cat.id}, ${"CMT-" + tag}, 100000, 'IDR', 1600000000, 16000, 'PO', '2026-12-08') returning id`;
// PO: IDR 16,000,000.00 = 10 × 1,600,000.00 ; USD 1,000.00
const [po] = await sql`insert into material_purchase_orders (organization_id, po_code, project_id, vendor_id, order_date, total_amount_usd_minor, total_amount_currency, total_amount_original_minor, fx_rate_at_order, commitment_ledger_id)
  values (${org.id}, ${"PO-" + tag}, ${proj.id}, ${vendor.id}, '2026-12-08', 100000, 'IDR', 1600000000, 16000, ${cmt.id}) returning id`;
const [line] = await sql`insert into material_po_lines (organization_id, po_id, line_number, material_name, unit_of_measure, quantity_ordered, unit_price_usd_minor, unit_price_original_minor)
  values (${org.id}, ${po.id}, 1, 'Concrete', 'm3', 10, 10000, 160000000) returning id`;
async function bill(n: string, subtotal: number) {
  const [b] = await sql`insert into dev_invoices (organization_id, invoice_number, invoice_type, vendor_id, project_id, related_po_id, issue_date, due_date, subtotal_minor, total_minor, currency, status)
    values (${org.id}, ${n + tag}, 'payable', ${vendor.id}, ${proj.id}, ${po.id}, '2026-12-08', '2027-01-08', ${subtotal}, ${subtotal}, 'IDR', 'issued') returning id`;
  return b.id as string;
}
await sql`set session_replication_role = origin`;
const bal = async () => BigInt((await sql`select current_balance_minor b from dev_bank_accounts where id=${bankIdr.id}`)[0].b);
const txns = async () => (await sql`select count(*)::int n from dev_transactions where organization_id=${org.id}`)[0].n as number;

// A — bill for half the PO before anything is delivered → not matched → refused, nothing written.
const b1 = await bill("BILL-1-", 800000000);
const bal0 = await bal();
const rA = await pay(b1, 800000000);
check("A billed ahead of delivery → refused without reason", !rA.ok && /ahead of delivery/.test(rA.ok ? "" : rA.error), rA.ok ? "" : rA.error);
check("A nothing written (bank, txn, invoice)", (await bal()) === bal0 && (await txns()) === 0 && (await sql`select paid_minor from dev_invoices where id=${b1}`)[0].paid_minor === "0");

// B — 5 of 10 delivered → matched → pays through the IDR bank in one tx.
await sql`update material_po_lines set quantity_delivered = 5 where id=${line.id}`;
const rB = await pay(b1, 800000000);
const [t] = await sql`select * from dev_transactions where organization_id=${org.id}`;
const [inv1] = await sql`select paid_minor, status from dev_invoices where id=${b1}`;
const [poRow] = await sql`select paid_amount_usd_minor, payment_status from material_purchase_orders where id=${po.id}`;
const [cmtRow] = await sql`select status from dev_commitments_ledger where id=${cmt.id}`;
check("B matched bill paid", rB.ok && inv1.status === "paid" && inv1.paid_minor === "800000000", rB.ok ? "" : rB.error);
check("B bank outflow recorded + balance moved", !!t && t.direction === "outflow" && t.amount_minor === "800000000" && t.amount_usd_minor === "50000" && (await bal()) === bal0 - BigInt(800000000));
check("B actual booked to PO commitment category", t?.category_id === cat.id && t?.related_commitment_id === cmt.id && t?.project_id === proj.id);
check("B PO + commitment advanced", poRow.paid_amount_usd_minor === "50000" && poRow.payment_status === "partially_paid" && cmtRow.status === "partially_paid");

// C — overpay refused.
const rC = await pay(b1, 1);
check("C overpayment refused", !rC.ok && /exceed/.test(rC.ok ? "" : rC.error));

// D — currency mismatch (USD account for IDR bill) → refused, rolled back.
await sql`update material_po_lines set quantity_delivered = 10 where id=${line.id}`;
const b2 = await bill("BILL-2-", 800000000);
const n0 = await txns();
const rD = await pay(b2, 100, { bank: bankUsd.id });
check("D bank currency mismatch refused + rolled back", !rD.ok && (await txns()) === n0 && (await sql`select paid_minor from dev_invoices where id=${b2}`)[0].paid_minor === "0", rD.ok ? "" : rD.error);

// E — two concurrent payments of 60% each on b2 → exactly one succeeds.
const [rE1, rE2] = await Promise.all([pay(b2, 480000000), pay(b2, 480000000)]);
const okE = [rE1, rE2].filter((r) => r.ok).length;
const [inv2] = await sql`select paid_minor from dev_invoices where id=${b2}`;
check("E concurrent payments: one wins, no overpay", okE === 1 && inv2.paid_minor === "480000000", `ok=${okE} paid=${inv2.paid_minor}`);

// F — a third bill pushes billing over the PO → needs a reason; with it, it pays and the reason is kept.
const b3 = await bill("BILL-3-", 100000000);
const rF1 = await pay(b3, 100000000);
check("F over-PO bill refused without reason", !rF1.ok && /Exceeds the purchase order/.test(rF1.ok ? "" : rF1.error), rF1.ok ? "" : rF1.error);
const rF2 = await pay(b3, 100000000, { reason: "variation order VO-3 signed" });
const [inv3] = await sql`select status, internal_notes from dev_invoices where id=${b3}`;
check("F with reason → paid, reason recorded", rF2.ok && inv3.status === "paid" && /variation order VO-3/.test(inv3.internal_notes ?? ""));

// G — another org cannot pay this org's bill.
const [org2] = await sql`insert into organizations (organization_code, name, organization_type) values (${"H" + tag}, 'Other', 'developer_client') returning id`;
const rG = await pay(b2, 1, { org: org2.id });
check("G foreign org → not found", !rG.ok && /not found/i.test(rG.ok ? "" : rG.error));

// H — snapshot + live-bill guard used by the PO "Pay" button.
check("H PO has a live bill → direct PO pay is blocked", await vb.poHasLiveBill(db, org.id, po.id));
const snap = (await vb.loadPoBillSnapshot(db, org.id, po.id))!;
check("H snapshot: received = full PO, billed = 3 bills", snap.receivedValueMinor === BigInt(1600000000) && snap.billedOtherMinor === BigInt(1700000000));

await sql.end();
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);

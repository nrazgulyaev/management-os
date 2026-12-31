// The approval limits refuse, on a THROWAWAY local Postgres with 0320 applied.
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const admin = await makeOrg("LimAdm", "developer");
const colleague = async (role: string) => {
  const w = await makeOrg("Lim" + role.replace(/_/g, ""), "developer", [role]);
  await sql`update app_users set organization_id = ${admin.orgId} where id = ${w.userId}`;
  return { ...w, orgId: admin.orgId };
};
const director = await colleague("director");
const finance = await colleague("finance_manager");
const operations = await colleague("operations_manager");
const org = admin.orgId;

const tiers: Array<[string, number, number | null, string]> = [
  ["purchase_request", 0, 50000, "auto_approved"], ["purchase_request", 50000, 500000, "project_manager"],
  ["purchase_request", 500000, 2500000, "director"], ["purchase_request", 2500000, null, "investor_approval"],
  ["change_order", 0, 100000, "project_manager"], ["change_order", 100000, null, "director"],
  ["distribution", 0, null, "reserved_matter"],
];
for (const [t, lo, hi, role] of tiers)
  await sql`insert into approval_thresholds (organization_id, threshold_type, amount_minor_min, amount_minor_max, required_role) values (${org}, ${t}, ${lo}, ${hi}, ${role})`;
await sql`insert into dev_fx_snapshots (organization_id, snapshot_date, rate_idr) values (${org}, current_date, 16000) on conflict do nothing`;
const { getFXAtDate } = await import("../../src/lib/development/server/fx");
const rate = (await getFXAtDate("IDR", new Date().toISOString().slice(0, 10)))!;
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${"lim" + tag}, 'P', 'Bali') returning id`;
const [ven] = await sql`insert into vendors (organization_id, vendor_code, legal_name, vendor_type) values (${org}, ${"V-" + tag}, 'V', 'material_supplier') returning id`;

const p = await import("../../src/lib/development/server/procurement/procurement-actions");
const co = await import("../../src/lib/development/server/change-orders/change-order-actions");
const mat = await import("../../src/lib/development/server/material-actions");
const dist = await import("../../src/lib/development/server/distribution-actions");

const idr = (dollars: number) => Math.round(dollars * rate * 100);
let n = 0;
const request = async (minor: number | null, currency = "IDR", status = "submitted") =>
  (await sql`insert into dev_os_purchase_requests (organization_id, request_code, requested_by, project_id, material_name, material_category, quantity, unit_of_measure, reason, required_by_date, estimated_cost_minor, estimated_currency, status)
    values (${org}, ${`PR-${tag}-${n++}`}, ${operations.userId}, ${proj.id}, 'Cement', 'Concrete', 10, 'bag', 'x', '2027-02-01', ${minor}, ${currency}, ${status}) returning id`)[0].id as string;
const quote = async (pr: string, minor: number, currency = "IDR") =>
  (await sql`insert into procurement_quotations (organization_id, purchase_request_id, vendor_id, total_amount_minor, currency) values (${org}, ${pr}, ${ven.id}, ${minor}, ${currency}) returning id`)[0].id as string;
const status = async (id: string) => (await sql`select status from dev_os_purchase_requests where id = ${id}`)[0].status;
const refused = (r: { error?: string }) => /needs approval by/.test(r.error ?? "");
const move = (w: typeof admin, requestId: string, newStatus: "approved" | "po_created" | "quotations_in_progress") => {
  loginAs(w);
  return act(() => p.transitionPurchaseRequest({ requestId, newStatus }));
};

const people = { operations, finance, director, admin };
const allowedFor: Array<[number, string[]]> = [
  [400, ["operations", "finance", "director", "admin"]], [3000, ["finance", "director", "admin"]],
  [20000, ["director", "admin"]], [30000, ["admin"]],
];
for (const [dollars, allowed] of allowedFor) {
  for (const [name, w] of Object.entries(people)) {
    const id = await request(idr(dollars));
    const r = await move(w, id, "approved");
    const ok = allowed.includes(name);
    check(`request of $${dollars} in rupiah, ${name}: ${ok ? "approves" : "refused"}`,
      ok ? !r.error && (await status(id)) === "approved" : refused(r) && (await status(id)) === "submitted", r.error);
  }
}
check("unknown amount needs a director", refused(await move(finance, await request(null), "approved")) && !(await move(director, await request(null), "approved")).error);
check("approval cannot be skipped by a later status", refused(await move(operations, await request(idr(3000)), "po_created"))
  && refused(await move(operations, await request(idr(3000), "IDR", "draft"), "quotations_in_progress")));

const select = (w: typeof admin, quotationId: string) => {
  loginAs(w);
  return act(() => p.selectQuotation({ quotationId }));
};
const orders = async () => Number((await sql`select count(*) c from material_purchase_orders where organization_id = ${org}`)[0].c);
const approved = await request(idr(3000));
await move(finance, approved, "approved");
const rWithin = await select(operations, await quote(approved, idr(4000)));
check("order within the approved amount: anyone may place it", !rWithin.error, rWithin.error);
const grown = await request(idr(3000));
await move(director, grown, "approved");
const big = await quote(grown, idr(9000));
const rGrown = await select(operations, big);
check("the quotation grew past the approval: refused, no order", refused(rGrown) && (await orders()) === 1, rGrown.error);
check("the director may place it", !(await select(director, big)).error && (await orders()) === 2);
check("a request nobody approved: refused", refused(await select(operations, await quote(await request(idr(3000)), idr(3000)))));

const direct = (w: typeof admin, dollars: number, unitUsd = dollars * 100) => {
  loginAs(w);
  return act(() => mat.createMaterialPO({
    poCode: `D-${tag}-${n++}`, projectId: proj.id, vendorId: ven.id, orderDate: "2026-12-31", totalAmountCurrency: "IDR", fxRateAtOrder: String(rate),
    lines: [{ lineNumber: 1, materialName: "Steel", unitOfMeasure: "pc", quantityOrdered: 1, unitPriceUsdMinor: unitUsd, unitPriceOriginalMinor: idr(dollars) }],
  }));
};
check("order without a request: same limits", refused(await direct(finance, 9000)) && !(await direct(director, 9000)).error && !(await direct(operations, 100)).error);
check("a false dollar total does not help", refused(await direct(finance, 9000, 1)));

const change = async (dollars: number) =>
  (await sql`insert into change_orders (organization_id, change_order_code, title, project_id, initiated_by_type, reason, scope_change_description, cost_impact_minor, cost_impact_currency)
    values (${org}, ${`CO-${tag}-${n++}`}, 'T', ${proj.id}, 'arconique_internal', 'design_error', 'x', ${idr(dollars)}, 'IDR') returning id`)[0].id as string;
const approveCo = (w: typeof admin, changeOrderId: string) => {
  loginAs(w);
  return act(() => co.transitionChangeOrder({ changeOrderId, to: "approved" }));
};
const small = await change(500), large = await change(5000), cut = await change(-5000);
check("change order $500: operations refused, finance approves", refused(await approveCo(operations, small)) && !(await approveCo(finance, small)).error);
check("change order $5,000: finance refused, director approves", refused(await approveCo(finance, large)) && !(await approveCo(director, large)).error);
check("a $5,000 reduction needs the director too", refused(await approveCo(finance, cut)));

const declare = (w: typeof admin) => {
  loginAs(w);
  return act(() => dist.declareDistribution({ projectId: proj.id, totalAmountUsdMinor: "100", distributionType: "capital_return", triggerReason: "manual", effectiveDate: "2027-02-01" }));
};
const rAdmin = await declare(admin);
check("distribution: director refused, the administrator gets past the limit", refused(await declare(director)) && /No active commitments/.test(rAdmin.error ?? ""), rAdmin.error);
loginAs(admin);
const [tier] = await p.listApprovalThresholds();
const rEdit = await act(() => p.updateApprovalThreshold(tier.id, { notes: "x" }));
check("the administrator may edit the limits", !rEdit.error, rEdit.error);
await done();

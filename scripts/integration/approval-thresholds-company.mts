// Approval limits belong to a company, on a THROWAWAY local Postgres with 0320 applied.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("LimA", "developer", ["director"]);
const B = await makeOrg("LimB", "developer", ["director"]);
await sql`delete from approval_thresholds where organization_id is null`;
await sql`insert into approval_thresholds (threshold_type, amount_minor_min, amount_minor_max, required_role, notes) values
  ('purchase_request', 0, 50000, 'auto_approved', ${tag}), ('purchase_request', 50000, null, 'director', ${tag}), ('change_order', 0, null, 'director', ${tag})`;

const act = await import("../../src/lib/development/server/procurement/procurement-actions");
const list = async (w: typeof A) => { loginAs(w); return act.listApprovalThresholds(); };
const standard = async () => JSON.stringify(await sql`select * from approval_thresholds where organization_id is null order by id`);
const fails = async (fn: () => Promise<unknown>) => { try { await fn(); return false; } catch { return true; } };

const before = await standard();
const seen = await list(A);
check("both start with the standard set", seen.length === 3 && (await list(B)).length === 3);

loginAs(A);
const tier = seen.find((t) => t.requiredRole === "auto_approved")!;
await act.updateApprovalThreshold(tier.id, { requiredRole: "reserved_matter" });
const a = await list(A);
check("A sees its change, nothing doubled", a.length === 3 && a.filter((t) => t.requiredRole === "reserved_matter").length === 1);
check("B still has the standard set", (await list(B)).every((t) => t.requiredRole !== "reserved_matter"));
check("the standard set is untouched", (await standard()) === before);

loginAs(B);
check("B cannot change A's limit", await fails(() => act.updateApprovalThreshold(a[0].id, { requiredRole: "director" })));
check("B cannot switch off A's limit", await fails(() => act.deactivateApprovalThreshold(a[0].id)));
check("A's limits did not move", JSON.stringify((await list(A)).map((t) => t.requiredRole)) === JSON.stringify(a.map((t) => t.requiredRole)));

loginAs(B);
await Promise.all([1, 2].map((n) => act.createApprovalThreshold({
  thresholdType: "custom", amountMinorMin: 0n, amountMinorMax: null, currency: "USD", requiredRole: "director", requiredApproverCount: n,
})));
check("two first changes at once make one copy", (await list(B)).length === 5);
check("A does not see B's new limits", (await list(A)).length === 3);

for (const t of await list(A)) { loginAs(A); await act.deactivateApprovalThreshold(t.id); }
check("A without limits stays empty, no fallback", (await list(A)).length === 0);
check("the standard set is still untouched", (await standard()) === before);
await done();

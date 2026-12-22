// Owner statement lifecycle and fee-rule ownership on a throwaway local Postgres:
// paid / voided are stored, a voided statement can be regenerated from scratch, and one
// company's general management fee rule never reaches another company's statement.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, fd, act, tag } from "./_harness/world.mts";

const A = await makeOrg("FA", "management");
const B = await makeOrg("FB", "management");
const fin = await import("../../src/features/finance/actions");
const { generateOwnerStatement, reproduceCronStatementSettings } = await import("../../src/features/finance/statement-generator");
const { listManagementFeeRules } = await import("../../src/features/finance/services");

async function world(orgId: string, n: string) {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${orgId}, ${n + tag}, ${n}, 'Bali') returning id`;
  const [v] = await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    return tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${p.id}, ${"v" + n + tag}, ${n}, ${randomUUID()}) returning id`;
  });
  const [o] = await sql`insert into owners (organization_id, display_name, email, commission_pct) values (${orgId}, ${"Owner " + n}, ${n + tag + "@example.test"}, 0.25) returning id`;
  await sql`insert into ownership_shares (owner_id, organization_id, villa_id, share_percent, model, starts_on, status) values (${o.id}, ${orgId}, ${v.id}, 100, 'individual', '2026-01-01', 'active')`;
  await sql`insert into bookings (organization_id, booking_code, villa_id, check_in, check_out, nights, gross_amount, currency, status) values (${orgId}, ${n + tag}, ${v.id}, '2026-11-10', '2026-11-13', 3, 1000, 'USD', 'confirmed')`;
  return { villa: v.id as string, owner: o.id as string };
}
const a = await world(A.orgId, "a");
const b = await world(B.orgId, "b");
const period = async (org: string) =>
  (await sql`insert into statement_periods (organization_id, period_start, period_end, label, status) values (${org}, '2026-11-01', '2026-11-30', 'Nov', 'open') returning id`)[0].id as string;
const periods: Record<string, string> = { [A.orgId]: await period(A.orgId), [B.orgId]: await period(B.orgId) };

loginAs(A);
const rule = await act(() => fin.createManagementFeeRuleAction(null, fd({ ruleName: "A general", feeModel: "percent_of_gross", feePercent: 18, startsOn: "2026-01-01", status: "active" })));
const [saved] = await sql`select organization_id from management_fee_rules where rule_name = 'A general' order by created_at desc limit 1`;
check("a rule with no villa or project is saved for the whole company", saved?.organization_id === A.orgId, JSON.stringify(rule.result ?? rule.error));
check("A sees its rule", (await listManagementFeeRules()).some((r) => r.ruleName === "A general"));

const gen = (org: string, w: typeof a, replaceVoided = false) =>
  generateOwnerStatement({
    ownerId: w.owner, periodId: periods[org], villaId: w.villa, organizationId: org, currency: "IDR", replaceVoided,
    settingsOverride: { ...reproduceCronStatementSettings(25), mgmtMode: "ledger" },
  });
const row = async (id: string) => (await sql`select * from owner_statements where id = ${id}`)[0];

const ga = await gen(A.orgId, a);
if (!ga.ok) throw new Error(ga.reason);
const sa = await row(ga.statementId);
const expected = (BigInt(sa.gross_revenue_minor) * 18n + 50n) / 100n;
check("A's own rule gives an 18% fee", BigInt(sa.gross_revenue_minor) > 0n && BigInt(sa.management_fee_minor) === expected, `${sa.management_fee_minor} vs ${expected}`);

loginAs(B);
check("B does not see A's rule", !(await listManagementFeeRules()).some((r) => r.ruleName === "A general"));
const gb = await gen(B.orgId, b);
if (!gb.ok) throw new Error(gb.reason);
const sb = await row(gb.statementId);
check("A's rule does not touch B's statement", BigInt(sb.gross_revenue_minor) > 0n && BigInt(sb.management_fee_minor) === 0n, String(sb.management_fee_minor));

loginAs(A);
const set = (next: string) => act(() => fin.setStatementStatusAction(null, fd({ id: sa.id, next })));
for (const next of ["issued", "approved", "paid"]) await set(next);
check("approved → paid is stored", (await row(sa.id)).status === "paid");
const again = await gen(A.orgId, a);
check("a paid statement is not regenerated", !again.ok);
await sql`update owner_statements set owner_state = 'acknowledged', owner_acked_at = now(), sent_at = now() where id = ${sa.id}`;
await set("voided");
check("paid → voided is stored", (await row(sa.id)).status === "voided");
check("the monthly job leaves a voided statement alone", !(await gen(A.orgId, a)).ok && (await row(sa.id)).status === "voided");
const re = await gen(A.orgId, a, true);
const fresh = await row(sa.id);
check("a voided statement is regenerated in place as a clean draft",
  re.ok && re.statementId === sa.id && fresh.status === "draft" && !fresh.issued_at && !fresh.approved_at && !fresh.sent_at && !fresh.owner_acked_at && fresh.owner_state === "pending",
  JSON.stringify(re));
check("the regenerated statement has the same net", BigInt(fresh.net_payout_minor) === BigInt(sa.net_payout_minor));

// A disputed statement is reissued: the original stays as history, the copy is the live one.
const { resolveDisputeAndReissue } = await import("../../src/features/finance/statement-actions");
await sql`update owner_statements set status = 'sent', owner_state = 'disputed' where id = ${sa.id}`;
const rr = await act(() => resolveDisputeAndReissue(sa.id));
const newId = (rr.result as { newStatementId?: string } | undefined)?.newStatementId ?? "";
const old = await row(sa.id);
check("a disputed statement is resolved and reissued", !!newId && old.owner_state === "superseded" && old.superseded_by_id === newId, JSON.stringify(rr.result ?? rr.error));
const n = async (id: string) => (await sql`select count(*)::int n from statement_lines where statement_id = ${id}`)[0].n;
check("the copy carries every line", (await n(newId)) > 0 && (await n(newId)) === (await n(sa.id)));
const after = await gen(A.orgId, a);
check("recalculation updates the copy, not the superseded original", after.ok && after.statementId === newId && (await row(sa.id)).owner_state === "superseded", JSON.stringify(after));
await done();

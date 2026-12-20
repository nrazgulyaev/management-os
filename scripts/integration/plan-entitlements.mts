// W7 plan entitlements on a THROWAWAY local Postgres (after 0221 applied and
// the subscription tables 0085/0096/0129/0191 exist): observe never blocks and
// records once per org+limit+day, enforce blocks at the limit (real actions:
// createProjectAction, inviteTeamMemberAction), comp/internal/platform-admin
// are exempt, lookup errors fail open, mode off records nothing, and org B
// cannot read/affect org A's usage.
// Run: see brief (env -i ... npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/plan-entitlements.mts)
import { sql, check, done, makeOrg, loginAs, act, fd, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("EntA", "management");
const B = await makeOrg("EntB", "management");
const C = await makeOrg("EntC", "management"); // comp
const D = await makeOrg("EntD", "management"); // internal plan
for (const [w, plan, comp] of [[A, "basic", false], [B, "basic", false], [C, "basic", true], [D, "internal", false]] as const) {
  await sql`insert into org_subscriptions (organization_id, plan_code, status, is_internal_comp) values (${w.orgId}, ${plan}, 'active', ${comp})`;
}

// A (basic: villas 3, projects 1, seats 5): 1 project + 3 villas.
const seedProject = async (org: string) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${"ent" + Math.random().toString(36).slice(2, 8)}, 'P', 'Bali') returning id`;
  return p.id as string;
};
await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  for (const w of [A, C, D]) {
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${w.orgId}, ${"ent" + Math.random().toString(36).slice(2, 8)}, 'P', 'Bali') returning id`;
    for (let k = 0; k < 3; k++) {
      await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"v" + k + Math.random().toString(36).slice(2, 7)}, ${"U" + k}, ${"V" + k}, gen_random_uuid(), 'ready')`;
    }
  }
});

const ent = await import("../../src/lib/billing/entitlements");
const gating = await import("../../src/lib/billing/gating");
const projectActions = await import("../../src/features/projects/actions");
const teamActions = await import("../../src/features/team/actions");
const events = async (org: string) =>
  await sql`select limit_code, decision, hits from entitlement_events where organization_id = ${org} order by limit_code, decision`;

// ---- usage counts are org-scoped
check("A villa usage = 3", (await ent.countUsage(A.orgId, "limit.villa_count")) === 3n);
check("B villa usage = 0 (org B cannot see A)", (await ent.countUsage(B.orgId, "limit.villa_count")) === 0n);
const sumB = await ent.getOrgUsageSummary(B.orgId);
check("B summary shows B's own zeros", sumB.usage.every((u) => u.current === 0n || u.code === "limit.user_seats"));
const sumA = await ent.getOrgUsageSummary(A.orgId);
check("A summary: plan Basic, villas 3/3", sumA.plan.planName === "Basic" && sumA.usage[0].current === 3n && sumA.usage[0].limit === 3n);

// ---- observe: never blocks, records once/day
process.env.ENTITLEMENTS_MODE = "observe";
loginAs(A);
const o1 = await ent.checkLimit({ organizationId: A.orgId, code: "limit.villa_count", action: "t" });
check("observe: allowed", o1.allowed && o1.decision === "observe_block");
let ev = await events(A.orgId);
check("observe: 1 event, hits=1", ev.length === 1 && ev[0].decision === "observe_block" && ev[0].hits === 1);
await ent.checkLimit({ organizationId: A.orgId, code: "limit.villa_count" });
ev = await events(A.orgId);
check("observe: same day dedupes (1 row, hits=2)", ev.length === 1 && ev[0].hits === 2);
check("observe: below limit not recorded", (await ent.checkLimit({ organizationId: B.orgId, code: "limit.villa_count" })).decision === "allow" && (await events(B.orgId)).length === 0);

// real action in observe: createProjectAction succeeds (redirects) despite 1/1 projects
const projForm = (n: string) => fd({ slug: "proj-" + n + tag, name: "Proj " + n, location: "Canggu", status: "active", managementStatus: "managed" });
const pObs = await act(() => projectActions.createProjectAction(null, projForm("obs")));
check("observe: createProjectAction not blocked", !!pObs.redirect || (pObs.result as { ok?: boolean } | undefined)?.ok === true, JSON.stringify(pObs));

// ---- enforce
process.env.ENTITLEMENTS_MODE = "enforce";
const e1 = await ent.checkLimit({ organizationId: A.orgId, code: "limit.villa_count" });
check("enforce: villa create blocked at 3/3", !e1.allowed && e1.decision === "block");
check("enforce: message clear", /Basic plan allows 3 villas/.test(e1.message ?? "") && /billing/i.test(e1.message ?? ""), e1.message);
check("enforce: block event recorded", (await events(A.orgId)).some((r) => r.decision === "block"));
const pEnf = await act(() => projectActions.createProjectAction(null, projForm("enf")));
const pRes = pEnf.result as { ok: boolean; error?: string } | undefined;
check("enforce: createProjectAction refused", pRes?.ok === false && /allows 1 project/.test(pRes.error ?? ""), JSON.stringify(pEnf));
const [{ n: projN }] = await sql`select count(*)::int n from projects where organization_id = ${A.orgId}`;
check("enforce: no project row inserted", projN === 2 /* seed + observe-mode one */, String(projN));
// bulk add counts
const e2 = await ent.checkLimit({ organizationId: B.orgId, code: "limit.villa_count", adding: 4 });
check("enforce: bulk add of 4 on 0/3 blocked", !e2.allowed);
check("enforce: bulk add of 3 on 0/3 ok", (await ent.checkLimit({ organizationId: B.orgId, code: "limit.villa_count", adding: 3 })).allowed);
// seats: fill A to 5
await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  for (let k = 0; k < 4; k++) await tx`insert into app_users (email, full_name, organization_id, status) values (${"s" + k + tag + "@example.test"}, 'S', ${A.orgId}, 'active')`;
});
check("A seats = 5", (await ent.countUsage(A.orgId, "limit.user_seats")) === 5n);
const inv = await act(() => teamActions.inviteTeamMemberAction({ email: `new${tag}@example.test`, roleKey: "sales_manager", scope: "company_wide" }));
const invRes = inv.result as { ok: boolean; error?: string } | undefined;
check("enforce: invite refused at seat limit", invRes?.ok === false && /5 team seats/.test(invRes.error ?? ""), JSON.stringify(inv));
const [{ n: invN }] = await sql`select count(*)::int n from team_invitations where organization_id = ${A.orgId}`;
check("enforce: no invitation row", invN === 0);

// ---- exemptions in enforce
check("comp org exempt", (await ent.checkLimit({ organizationId: C.orgId, code: "limit.villa_count" })).reason === "comp_or_internal");
check("internal plan exempt", (await ent.checkLimit({ organizationId: D.orgId, code: "limit.villa_count" })).allowed);
process.env.PLATFORM_ADMIN_EMAILS = A.email;
const pa = await ent.checkLimit({ organizationId: A.orgId, code: "limit.villa_count" });
check("platform admin exempt", pa.allowed && pa.reason === "platform_admin");
delete process.env.PLATFORM_ADMIN_EMAILS;
check("org with no subscription fails open", (await ent.checkLimit({ organizationId: "00000000-0000-4000-8000-000000000001", code: "limit.villa_count" })).reason === "no_subscription");
const E = await makeOrg("EntE", "management");
await sql`insert into org_subscriptions (organization_id, plan_code, status) values (${E.orgId}, 'enterprise', 'active')`;
check("enterprise (no limit rows) = no cap", (await ent.checkLimit({ organizationId: E.orgId, code: "limit.villa_count", adding: 9999 })).reason === "no_limit_defined");

// ---- fail-open on lookup error
await sql`alter table plan_features rename to plan_features_x`;
const origErr = console.error; console.error = () => {};
const fo = await ent.checkLimit({ organizationId: A.orgId, code: "limit.villa_count" });
console.error = origErr;
await sql`alter table plan_features_x rename to plan_features`;
check("lookup error fails open", fo.allowed && fo.reason === "lookup_failed");

// ---- gating.requireWithinLimit now safe
let threw = false;
try { await gating.requireWithinLimit(A.orgId, "limit.villa_count", 3); } catch { threw = true; }
check("requireWithinLimit throws in enforce at limit", threw);
let threw2 = false;
try { await gating.requireWithinLimit(A.orgId, "limit.ai_monthly_usd", 999999); } catch { threw2 = true; }
check("requireWithinLimit: flag absent from plan = no cap (no lock-out)", !threw2);
let threw3 = false;
try { await gating.requireWithinLimit(C.orgId, "limit.villa_count", 99); } catch { threw3 = true; }
check("requireWithinLimit: comp exempt", !threw3);
process.env.ENTITLEMENTS_MODE = "observe";
let threw4 = false;
try { await gating.requireWithinLimit(A.orgId, "limit.villa_count", 3); } catch { threw4 = true; }
check("requireWithinLimit: observe never throws", !threw4);

// ---- off: nothing recorded
process.env.ENTITLEMENTS_MODE = "off";
const before = (await sql`select count(*)::int n from entitlement_events`)[0].n;
const off = await ent.checkLimit({ organizationId: A.orgId, code: "limit.villa_count" });
check("off: allowed, nothing recorded", off.allowed && off.reason === "mode_off" && (await sql`select count(*)::int n from entitlement_events`)[0].n === before);
delete process.env.ENTITLEMENTS_MODE;
check("default mode is observe", ent.getEntitlementsMode() === "observe");

// ---- platform admin read side
const adm = await import("../../src/lib/billing/entitlements-admin");
const status = await adm.listOrgLimitStatus();
const aRow = status.find((s) => s.organizationId === A.orgId);
const cRow = status.find((s) => s.organizationId === C.orgId);
check("admin list: A flagged full/over, comp exempt", !!aRow && (aRow.worst === "full" || aRow.worst === "over") && cRow?.exempt === true && cRow.worst === "ok");
const evs = await adm.listEntitlementEvents(30);
check("admin events include A", evs.some((e) => e.organizationId === A.orgId));

await sql`delete from entitlement_events where organization_id in ${sql([A.orgId, B.orgId, C.orgId, D.orgId])}`;
await done();

// Back-office Development OS actions are for staff: a portal account belongs to
// the organisation too and must be refused. Local DB only.
// Run: see mgmt-write-flow.mts header (same env / flags).
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, fd, tag } from "./_harness/world.mts";

const A = await makeOrg("SG", "developer");
const portal = await makeOrg("SGP", "developer", []);
await sql`update app_users set organization_id = ${A.orgId} where id = ${portal.userId}`;
const cabinet = await makeOrg("SGC", "developer", []);
await sql`update app_users set organization_id = ${A.orgId} where id = ${cabinet.userId}`;
const [role] = await sql`insert into app_user_roles (user_id, role_key, scope) values (${cabinet.userId}, 'site_supervisor', 'company_wide') returning id`;
check("cabinet role seeded", !!role);

const inv = await import("../../src/lib/development/server/investor-actions");
const ven = await import("../../src/lib/development/server/vendor-actions");
const ms = await import("../../src/lib/development/server/milestone-actions");

const count = async (t: string) => (await sql`select count(*)::int n from ${sql(t)} where organization_id = ${A.orgId}`)[0].n as number;
const investor = (code: string) => ({ investorCode: code, investorType: "lp_private" as const, legalName: "LP", primaryCurrency: "USD" as const, reportingLanguage: "en" as const });

loginAs(portal);
const r1 = await act(() => inv.createInvestor(investor(`P-${tag}`)));
check("portal account cannot create an investor", !!r1.error && (await count("investors")) === 0, r1.error ?? "created");
const r2 = await act(() => ven.createVendor({ vendorCode: `P-${tag}`, legalName: "V", vendorType: "other" }));
check("portal account cannot create a vendor", !!r2.error && (await count("vendors")) === 0, r2.error ?? "created");
const r3 = await act(() => ms.recordMilestonePayment(fd({ milestoneId: randomUUID(), amountUsdMinor: 100, fxRateUsdToIdr: 16000 })));
check("portal account cannot record an instalment payment", /Internal access/.test(r3.error ?? ""), r3.error ?? JSON.stringify(r3.result));

loginAs(cabinet);
const r4 = await act(() => inv.createInvestor(investor(`C-${tag}`)));
check("cabinet-only staff can still create an investor", !r4.error && (await count("investors")) === 1, r4.error ?? "");

loginAs(A);
const r5 = await act(() => inv.createInvestor(investor(`A-${tag}`)));
check("org admin can create an investor", !r5.error && (await count("investors")) === 2, r5.error ?? "");
await done();

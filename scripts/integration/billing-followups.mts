// Wave 8 billing follow-ups on a THROWAWAY local Postgres (DB t_w8c):
// Dev OS billing page readers are org-scoped (overview + usage) and the platform
// dunning list shows past-due / suspended orgs, excludes comp + healthy orgs,
// counts reminders per failure episode.
import { sql, check, done, makeOrg } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const { getBillingOverview } = await import("../../src/features/billing/billing-overview.ts");
const { getOrgUsageSummary } = await import("../../src/lib/billing/entitlements.ts");
const { listDunningOrgs } = await import("../../src/app/(platform-app)/platform/billing/queries.ts");

const A = await makeOrg("FuA", "development");
const B = await makeOrg("FuB", "development");
const C = await makeOrg("FuC", "management"); // comp, forced into grace
const D = await makeOrg("FuD", "management"); // healthy
const E = await makeOrg("FuE", "management"); // suspended by dunning

const seed = async (orgId: string, status: string, o: { comp?: boolean; pastDue?: string | null } = {}) =>
  (
    await sql`insert into org_subscriptions (organization_id, plan_code, status, stripe_customer_id, is_internal_comp, past_due_since, current_period_ends_at)
              values (${orgId}, 'pro', ${status}, ${"cus_" + orgId.slice(0, 8)}, ${o.comp ?? false},
                      ${o.pastDue ? sql`now() - ${o.pastDue}::interval` : null}, now() + interval '20 days') returning id`
  )[0].id as string;

const subA = await seed(A.orgId, "grace", { pastDue: "4 days" });
const subB = await seed(B.orgId, "active");
const subC = await seed(C.orgId, "grace", { comp: true, pastDue: "30 days" });
await seed(D.orgId, "active");
const subE = await seed(E.orgId, "suspended", { pastDue: "12 days" });

const inv = (orgId: string, id: string, status: string) =>
  sql`insert into billing_invoices (organization_id, stripe_invoice_id, number, status, currency, amount_due_minor, amount_paid_minor, invoice_created_at)
      values (${orgId}, ${id}, ${"N-" + id}, ${status}, 'usd', 4900, 0, now())`;
await inv(A.orgId, "in_a1", "open");
await inv(B.orgId, "in_b1", "paid");
// current-episode reminders reuse the subscription's own past_due_since; old-episode ones pass an offset
const reminder = (orgId: string, subId: string, day: number, oldSince?: string) =>
  sql`insert into billing_dunning_reminders (organization_id, subscription_id, past_due_since, stage_day, kind, recipients, email_status)
      select ${orgId}, id, ${oldSince ? sql`now() - ${oldSince}::interval` : sql`past_due_since`}, ${day}, 'reminder', 1, 'dry_run'
        from org_subscriptions where id = ${subId}`;
await reminder(A.orgId, subA, 0);
await reminder(A.orgId, subA, 3);
await reminder(E.orgId, subE, 0);
// stale reminder from an OLDER episode of A (different past_due_since) must not count
await reminder(A.orgId, subA, 7, "40 days");

// ---- Dev OS billing page readers: org-scoped ----
const ovA = await getBillingOverview(A.orgId);
const ovB = await getBillingOverview(B.orgId);
check("overview A: own sub (grace, past due) + own invoice only", ovA.sub?.status === "grace" && ovA.sub.pastDueSince !== null && ovA.invoices.length === 1 && ovA.invoices[0].number === "N-in_a1");
check("overview B: own invoice only, no past-due leak from A", ovB.invoices.length === 1 && ovB.invoices[0].number === "N-in_b1" && ovB.sub?.pastDueSince === null);
const usA = await getOrgUsageSummary(A.orgId);
const usB = await getOrgUsageSummary(B.orgId);
check("usage summary resolves per org (plan present, rows for each limit)", usA.plan.hasSubscription && usB.plan.hasSubscription && usA.usage.length === usB.usage.length && usA.usage.length > 0);
const noSub = await makeOrg("FuN", "development");
check("org without subscription: honest empty overview", (await getBillingOverview(noSub.orgId)).sub === null);

// ---- Platform dunning list ----
const list = await listDunningOrgs(new Date());
const codes = new Set(list.map((r) => r.organizationId));
check("dunning list includes grace org A and suspended org E", codes.has(A.orgId) && codes.has(E.orgId));
check("dunning list excludes comp org (even in grace)", !codes.has(C.orgId));
check("dunning list excludes healthy orgs B/D", !codes.has(B.orgId) && !codes.has(D.orgId));
const rA = list.find((r) => r.organizationId === A.orgId)!;
const rE = list.find((r) => r.organizationId === E.orgId)!;
check("A: state grace, 4 days, 2 reminders (old episode ignored), invoice open", rA.status === "grace" && rA.daysPastDue === 4 && rA.remindersSent === 2 && rA.lastInvoiceStatus === "open");
check("E: suspended, 12 days, 1 reminder, no invoice", rE.status === "suspended" && rE.daysPastDue === 12 && rE.remindersSent === 1 && rE.lastInvoiceStatus === null);
check("oldest past-due first", list.findIndex((r) => r.organizationId === E.orgId) < list.findIndex((r) => r.organizationId === A.orgId));
void subC;
await done();

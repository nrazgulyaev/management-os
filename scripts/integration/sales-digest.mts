// Dev OS sales morning digest on a THROWAWAY local Postgres (after drizzle/0220 is applied):
// opt in / out, idempotent double run, org scoping, zero-skip, org B attacking org A.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const { setSalesDigestOptIn } = await import("../../src/lib/development/server/sales/my-day-actions");
const { runSalesDigestForOrg, getSalesDigestOptIn } = await import("../../src/lib/development/server/sales/digest");

const A = await makeOrg("DigA", "developer");
const B = await makeOrg("DigB", "developer");
const mkUser = async (org: string, n: string) => {
  const auth = randomUUID();
  await sql`insert into auth.users (id) values (${auth})`;
  const email = `dig${n}-${tag}@example.test`;
  const [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${auth}, ${email}, ${"U" + n}, ${org}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = 'super_admin'`;
  return { orgId: org, userId: u.id as string, authId: auth, email };
};
const A2 = await mkUser(A.orgId, "2"); // second user in A, never opts in
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mk = async (org: string, assigned: string | null, name: string) => {
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"dg" + tag + Math.floor(Math.random() * 1e6)}, 'P', 'Uluwatu') returning id`;
    const [c] = await tx`insert into contacts (organization_id, full_name) values (${org}, ${name}) returning id`;
    await tx`insert into contact_roles (contact_id, organization_id, role, scope, scope_project_id, status, started_at, assigned_to)
      values (${c.id}, ${org}, 'lead', 'project', ${p.id}, 'new', ${hoursAgo(24 * 5)}, ${assigned})`;
  };
  await mk(A.orgId, A.userId, "A Lead");
  await mk(B.orgId, B.userId, "B Lead");
});

const notifs = async (user: string) =>
  await sql`select * from notification_queue where recipient_id = ${user} and template_key = 'dev_sales_morning_digest'`;

// --- opt in / out
loginAs(A);
check("default off", (await getSalesDigestOptIn(A.orgId, A.userId)) === false);
let r = await act(() => setSalesDigestOptIn(true));
check("opt in ok", r.result?.ok === true, JSON.stringify(r));
check("opted in", (await getSalesDigestOptIn(A.orgId, A.userId)) === true);

// --- run: one notification with link, org-scoped
let m = await runSalesDigestForOrg(A.orgId);
check("sent 1", m.sent === 1 && m.optedIn === 1, JSON.stringify(m));
let n = await notifs(A.userId);
check("one queued notification", n.length === 1);
check("in_app + internal_user", n[0].channel === "in_app" && n[0].recipient_type === "internal_user");
check("org stamped", n[0].organization_id === A.orgId);
check("links to My Day", (n[0].payload as { href: string }).href === "/development-os/sales/my-day");
check("body mentions leads", /new leads waiting/.test(n[0].body), n[0].body);
check("non-opted user got nothing", (await notifs(A2.userId)).length === 0);

// --- idempotent double run
m = await runSalesDigestForOrg(A.orgId);
check("2nd run sends nothing", m.sent === 0 && m.alreadySent === 1, JSON.stringify(m));
check("still one notification", (await notifs(A.userId)).length === 1);
// even if the claim is wiped, the dedupe key suppresses while queued
await sql`update dev_sales_digest_prefs set last_sent_on = null where organization_id = ${A.orgId}`;
await runSalesDigestForOrg(A.orgId);
check("dedupe key suppresses re-queue", (await notifs(A.userId)).length === 1);

// --- org scoping: running B's org never touches A's user, and B has no opt-ins
m = await runSalesDigestForOrg(B.orgId);
check("org B run: no opted-in users", m.optedIn === 0 && m.sent === 0, JSON.stringify(m));
// B attacks A: opting in as B only writes B's row
loginAs(B);
await act(() => setSalesDigestOptIn(true));
const rows = await sql`select organization_id, user_id from dev_sales_digest_prefs where user_id in (${A.userId}, ${B.userId})`;
check("B's pref stamped with B's org", rows.some((x) => x.user_id === B.userId && x.organization_id === B.orgId));
check("A's pref untouched", rows.filter((x) => x.user_id === A.userId).length === 1 && (await getSalesDigestOptIn(A.orgId, A.userId)) === true);
check("cross-org read is false", (await getSalesDigestOptIn(B.orgId, A.userId)) === false);
// a user's pref row pointing at another org's user must not fire
await sql`insert into dev_sales_digest_prefs (organization_id, user_id, enabled) values (${B.orgId}, ${A2.userId}, true) on conflict do nothing`;
m = await runSalesDigestForOrg(B.orgId);
check("foreign user in pref row ignored", (await notifs(A2.userId)).length === 0, JSON.stringify(m));

// --- zero-skip
loginAs(A2);
await act(() => setSalesDigestOptIn(true));
m = await runSalesDigestForOrg(A.orgId);
check("zero-skip for user with... (unassigned leads count for everyone)", m.optedIn === 2);
await sql`delete from contact_roles where organization_id = ${A.orgId}`;
await sql`update dev_sales_digest_prefs set last_sent_on = null where organization_id = ${A.orgId}`;
const before = (await notifs(A2.userId)).length;
m = await runSalesDigestForOrg(A.orgId);
check("nothing open -> no notifications", m.sent === 0 && m.skippedZero === 2 && (await notifs(A2.userId)).length === before, JSON.stringify(m));

// --- opt out
loginAs(A);
await act(() => setSalesDigestOptIn(false));
check("opted out", (await getSalesDigestOptIn(A.orgId, A.userId)) === false);
m = await runSalesDigestForOrg(A.orgId);
check("opt-out excluded from run", m.optedIn === 1, JSON.stringify(m));

done();

import Link from "next/link";
import { eq } from "drizzle-orm";
import { FigureStrip, StateDot, WorkCard, type Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { getCabinetAccess } from "@/features/keystone/access";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getBootstrapState } from "@/features/auth/bootstrap";
import {
  isDbConfigured,
  isSupabaseAuthConfigured,
  isSupabaseAdminConfigured,
  isDemoMode,
} from "@/lib/env";
import { getDb } from "@/lib/db/client";
import { orgSubscriptions, subscriptionPlans } from "@/lib/db/schema/subscriptions";
import { APP_TIME_ZONE } from "@/lib/timezone";

/** Real subscription summary for the card (no fabricated plan copy). */
async function getOrgSubscriptionSummary(orgId: string | null | undefined): Promise<{
  planName: string;
  status: string;
  periodLine: string | null;
} | null> {
  const db = getDb();
  if (!db || !orgId) return null;
  const [row] = await db
    .select({
      planCode: orgSubscriptions.planCode,
      displayName: subscriptionPlans.displayName,
      status: orgSubscriptions.status,
      trialEndsAt: orgSubscriptions.trialEndsAt,
      currentPeriodEndsAt: orgSubscriptions.currentPeriodEndsAt,
    })
    .from(orgSubscriptions)
    .leftJoin(
      subscriptionPlans,
      eq(subscriptionPlans.planCode, orgSubscriptions.planCode),
    )
    .where(eq(orgSubscriptions.organizationId, orgId))
    .limit(1);
  if (!row) return null;
  const fmt = (d: Date | null) =>
    d
      ? new Date(d).toLocaleDateString("en-GB", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short" })
      : null;
  const periodLine =
    row.status === "trial" && row.trialEndsAt
      ? `trial ends ${fmt(row.trialEndsAt)}`
      : row.currentPeriodEndsAt
        ? `period ends ${fmt(row.currentPeriodEndsAt)}`
        : null;
  return {
    planName: row.displayName ?? row.planCode,
    status: row.status,
    periodLine,
  };
}

export const metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

const GROUPS: { title: string; links: { href: string; label: string; hint: string }[] }[] = [
  {
    title: "People",
    links: [
      { href: "/dashboard/settings/team", label: "Team", hint: "Invite people, change roles, close access" },
      { href: "/dashboard/settings/roles/matrix", label: "Roles", hint: "What each role can see and do" },
      { href: "/dashboard/settings/users", label: "Logins", hint: "Every account in the workspace" },
      { href: "/dashboard/settings/account-security", label: "Your security", hint: "Password and two-step sign-in" },
    ],
  },
  {
    title: "Connections",
    links: [
      { href: "/dashboard/settings/integrations", label: "Integrations", hint: "Booking platforms, payments, messages" },
      { href: "/dashboard/settings/claude-connector", label: "Claude", hint: "Let Claude read this workspace" },
      { href: "/dashboard/settings/partner-api", label: "Partner API", hint: "Availability and quotes for partners" },
      { href: "/dashboard/settings/ai-agents", label: "AI assistants", hint: "Switch them on and set limits" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/dashboard/settings/company", label: "Our company", hint: "Legal name, who signs, bank account" },
      { href: "/dashboard/settings/branding", label: "Branding", hint: "Name, logo and colour guests and owners see" },
      { href: "/dashboard/finance/statement-settings", label: "Owner statements", hint: "What goes into a monthly statement" },
      { href: "/dashboard/audit", label: "Audit log", hint: "Who changed what, and when" },
      { href: "/dashboard/settings/support", label: "Help from Arconique", hint: "Write to us, the answer comes here" },
    ],
  },
];

export default async function SettingsPage() {
  if (!(await getCabinetAccess()).canSee("users")) return <CabinetGate cabinet="Settings" />;
  const ctx = await getCurrentUserContext();
  const bootstrap = isDbConfigured()
    ? await getBootstrapState()
    : { stage: "db_missing" as const };
  const subscription = await getOrgSubscriptionSummary(
    ctx.appUser?.organizationId,
  ).catch(() => null);
  // Same readiness signal the /api/billing/portal route uses — without
  // these keys the route answers 503, so the button must not render.
  const stripeConfigured = Boolean(
    process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PUBLISHABLE_KEY,
  );

  const dbOn = isDbConfigured();
  const authOn = isSupabaseAuthConfigured();
  const adminOn = isSupabaseAdminConfigured();
  const live = ctx.mode === "live";

  const checks: { label: string; value: string; tone: Tone }[] = [
    { label: "Database", value: dbOn ? "Works" : "Not set up", tone: dbOn ? "ok" : "danger" },
    { label: "Sign-in", value: authOn ? "Works" : "Not set up", tone: authOn ? "ok" : "danger" },
    { label: "Background jobs", value: adminOn ? "Allowed" : "Not set up", tone: adminOn ? "ok" : "warn" },
    { label: "Access rules", value: live ? "Enforced" : "Demo, not enforced", tone: live ? "ok" : "danger" },
    {
      label: "First administrator",
      value: bootstrap.stage === "locked_requires_secret" ? "Set" : bootstrap.stage === "needs_super_admin" ? "Not linked yet" : "Unknown",
      tone: bootstrap.stage === "locked_requires_secret" ? "ok" : "warn",
    },
    { label: "Demo notices", value: isDemoMode() ? "Shown" : "Off", tone: isDemoMode() ? "warn" : "quiet" },
  ];
  const broken = checks.filter((c) => c.tone === "danger").length;

  return (
    <div className="work">
      <header className="page-header">
        <div className="left">
          <h1>Settings</h1>
          <p>People, connections and the company itself.</p>
        </div>
        <div className="actions">
          {/* An API redirect: a <Link> would prefetch it and log an error. */}
          {stripeConfigured && (
            <a href="/api/billing/portal" className="btn btn-ghost">
              Customer portal
            </a>
          )}
          <Link href="/dashboard/billing/upgrade" className="btn btn-ghost">
            Change plan
          </Link>
          {ctx.appUser && (
            <form method="post" action="/auth/sign-out">
              <button type="submit" className="btn btn-ghost">
                Sign out
              </button>
            </form>
          )}
        </div>
      </header>

      <FigureStrip
        lead={{
          label: "Your plan",
          value: <span className="plan">{subscription?.planName ?? "No plan"}</span>,
          sub: subscription ? [humanize(subscription.status), subscription.periodLine].filter(Boolean).join(", ") : "No subscription on file",
        }}
        rest={[
          {
            label: "Signed in as",
            value: ctx.appUser?.fullName ?? "Nobody",
            sub: ctx.appUser ? `${ctx.appUser.email}${ctx.roles.length > 0 ? `, ${ctx.roles.map((r) => humanize(r).toLowerCase()).join(", ")}` : ""}` : "sign in to change settings",
          },
          { label: "System", value: broken > 0 ? `${broken} to fix` : "Works", sub: live ? "live workspace" : "demo workspace", tone: broken > 0 ? "danger" : undefined },
        ]}
      />

      <div className="set-cols">
        {GROUPS.map((g) => (
          <WorkCard key={g.title} title={g.title}>
            <ul className="set-links">
              {g.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href}>{l.label}</Link>
                  <small>{l.hint}</small>
                </li>
              ))}
            </ul>
          </WorkCard>
        ))}
      </div>

      <WorkCard title="System check">
        <dl className="set-checks">
          {checks.map((c) => (
            <div key={c.label}>
              <dt>{c.label}</dt>
              <dd>
                <StateDot tone={c.tone}>{c.value}</StateDot>
              </dd>
            </div>
          ))}
        </dl>
      </WorkCard>
    </div>
  );
}

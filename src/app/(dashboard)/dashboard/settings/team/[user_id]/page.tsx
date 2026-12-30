/** One person of the team: what they can open, who may change it, and how it was before. */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { EmptyState } from "@/components/ui/empty-state";
import { getDb } from "@/lib/db/client";
import { appUsers, roles, userRoles } from "@/lib/db/schema/identity";
import { appUserRoles } from "@/lib/db/schema/role-cabinets";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { listAssignableInternalRoles } from "@/features/team/actions";
import { ROLE_DESCRIPTIONS } from "@/features/team/role-descriptions";
import { roleName } from "@/features/team/role-name";
import { CompanyAdminToggle } from "@/components/team/company-admin-toggle";
import { humanize, showDate } from "@/lib/display";
import { initials } from "@/lib/initials";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { TeamRowActions } from "../row-actions";
import { ChangeRoleForm } from "./change-role-form";
import { InternalRolesForm } from "./internal-roles-form";

export const metadata: Metadata = { title: "Person · Settings" };
export const dynamic = "force-dynamic";

const STATE: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Works", tone: "ok" },
  invited: { label: "Invited", tone: "warn" },
  suspended: { label: "Access closed", tone: "danger" },
  archived: { label: "Left", tone: "quiet" },
};

const crumb = { href: "/dashboard/settings/team", label: "Team" };
const buildRole = (key: string) => ROLE_DESCRIPTIONS[key as keyof typeof ROLE_DESCRIPTIONS]?.label ?? humanize(key);

export default async function TeamMemberPage({
  params,
}: {
  params: Promise<{ user_id: string }>;
}) {
  const { user_id: userId } = await params;
  notFoundUnlessUuid(userId);
  const db = getDb();
  if (!db) {
    return (
      <div className="work">
        <WorkHead crumb={crumb} title="Person" />
        <EmptyState title="This person cannot be shown now" description="The database is not connected yet." />
      </div>
    );
  }

  // IDOR fix (defect 1): org-scope the user lookup to the caller's org.
  const ctx = await getCurrentUserContext();
  const orgId = ctx.appUser?.organizationId ?? null;

  const user = await db
    .select()
    .from(appUsers)
    .where(
      orgId
        ? and(eq(appUsers.id, userId), eq(appUsers.organizationId, orgId))
        : eq(appUsers.id, userId),
    )
    .limit(1)
    .then((rows) => rows[0]);
  if (!user) notFound();
  // Defence in depth: even if the DB row resolved, never render a member who
  // belongs to a different org.
  if (orgId && user.organizationId !== orgId) notFound();

  const grants = await db
    .select()
    .from(appUserRoles)
    .where(eq(appUserRoles.userId, userId))
    .orderBy(desc(appUserRoles.grantedAt));

  const activeGrants = grants.filter((g) => g.isActive);
  const historyGrants = grants.filter((g) => !g.isActive);
  const currentPrimary = activeGrants.find((g) => g.isPrimary) ?? activeGrants[0];

  // Internal (user_roles) grants — the /dashboard cabinets.
  const internalRoleRows = await db
    .select({ key: roles.key })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(userRoles.userId, userId));
  const currentInternalRoles = internalRoleRows.map((r) => r.key);
  const assignableInternalRoles = await listAssignableInternalRoles();
  // Company admins (super_admin role in THIS company) may promote teammates.
  const canManageCompanyAdmins = ctx.mode === "live" && (ctx.isOrgAdmin || ctx.isSuperAdmin);
  const canAssignRoles =
    ctx.mode === "demo" || ctx.isSuperAdmin || ctx.isOrgAdmin || ctx.roles.includes("director");

  const state = STATE[user.status] ?? { label: humanize(user.status), tone: "quiet" as Tone };
  const isAdmin = currentInternalRoles.includes("super_admin");
  const isSelf = ctx.appUser?.id === user.id;

  return (
    <div className="work">
      <WorkHead
        crumb={crumb}
        title={user.fullName}
        lead={user.email}
        actions={!isSelf && user.status === "active" ? <TeamRowActions kind="user" userId={user.id} currentStatus={user.status} /> : undefined}
      />
      <section className="person" aria-label="Now">
        <span className="face" aria-hidden>
          {initials(user.fullName)}
        </span>
        <div>
          <b>{currentInternalRoles.length > 0 ? currentInternalRoles.map(roleName).join(", ") : activeGrants.length > 0 ? activeGrants.map((g) => buildRole(g.roleKey)).join(", ") : "No role yet"}</b>
          <small>
            In the team since {showDate(user.createdAt)}
            {user.authUserId ? "" : ", has not set a password yet"}
          </small>
        </div>
        <StateDot tone={state.tone}>{state.label}</StateDot>
      </section>

      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="Role in Management OS" note="A person can have several, the rights add up">
            <InternalRolesForm
              userId={user.id}
              userName={user.fullName}
              // The administrator right is changed in its own card.
              currentRoleKeys={currentInternalRoles.filter((k) => k !== "super_admin")}
              assignableRoles={assignableInternalRoles.map((r) => ({ key: r.key, label: roleName(r.key) }))}
              canManage={canAssignRoles}
            />
          </WorkCard>
          <WorkCard title="Role in Development OS" note="Only for people who work on construction">
            <ChangeRoleForm userId={user.id} userName={user.fullName} currentRoleKey={currentPrimary?.roleKey ?? null} canManage={canAssignRoles} />
          </WorkCard>
        </main>
        <aside className="case-rail">
          {canManageCompanyAdmins && (
            <WorkCard title="Administrator">
              <CompanyAdminToggle userId={user.id} userName={user.fullName} isAdmin={isAdmin} isSelf={isSelf} />
            </WorkCard>
          )}
          <WorkCard title="Earlier roles">
            {historyGrants.length === 0 ? (
              <p className="case-none">No earlier Development OS roles.</p>
            ) : (
              <ul className="stays entries">
                {historyGrants.map((g) => (
                  <li key={g.id}>
                    <div className="when">
                      <b>{buildRole(g.roleKey)}</b>
                      <small>
                        {showDate(g.grantedAt)} to {g.revokedAt ? showDate(g.revokedAt) : "unknown"}
                      </small>
                      {g.revocationReason && <small>{humanize(g.revocationReason)}</small>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </WorkCard>
        </aside>
      </div>
    </div>
  );
}

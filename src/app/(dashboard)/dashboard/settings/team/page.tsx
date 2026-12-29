/**
 * Stage 9.D — owner team management.
 *
 * Lists current team members + their active app_user_roles + pending
 * invitations. Owner / admin can invite new members, resend pending
 * invitations, revoke pending invitations, and revoke active members.
 */

import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import { and, desc, eq, inArray } from "drizzle-orm";
import { StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { EmptyState } from "@/components/ui/empty-state";
import { getDb } from "@/lib/db/client";
import { appUsers, roles, userRoles } from "@/lib/db/schema/identity";
import { appUserRoles } from "@/lib/db/schema/role-cabinets";
import { teamInvitations } from "@/lib/db/schema/team-invitations";
import { getCurrentUserContext } from "@/features/auth/permissions";
import Link from "next/link";
import { AddStaffForm } from "@/components/team/add-staff-form";
import { staffRoleLabel } from "@/features/team/product-staff-roles";
import { TeamRowActions } from "./row-actions";

export const metadata: Metadata = { title: "Team · Settings" };
export const dynamic = "force-dynamic";

const STATE: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Works", tone: "ok" },
  invited: { label: "Invited", tone: "warn" },
  suspended: { label: "Access closed", tone: "danger" },
  archived: { label: "Left", tone: "quiet" },
};

const head = (actions?: React.ReactNode) => (
  <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Team" lead="Who works here, what they can open, and who is still to accept an invitation." actions={actions} />
);

export default async function TeamSettingsPage() {
  const db = getDb();
  if (!db) {
    return (
      <div className="work">
        {head()}
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </div>
    );
  }

  // IDOR fix (defect 1): org-scope every list to the caller's organization.
  // The previous queries selected ALL app_users / app_user_roles /
  // team_invitations across every tenant.
  const ctx = await getCurrentUserContext();
  const orgId = ctx.appUser?.organizationId ?? null;
  if (!orgId) {
    return (
      <div className="work">
        {head()}
        <EmptyState
          title="No organization context"
          description="Sign in with a team account to manage members."
        />
      </div>
    );
  }

  // Pull active app_users (org-scoped) + their cabinet role grants.
  const userRows = await db
    .select({
      id: appUsers.id,
      email: appUsers.email,
      fullName: appUsers.fullName,
      status: appUsers.status,
      createdAt: appUsers.createdAt,
    })
    .from(appUsers)
    .where(eq(appUsers.organizationId, orgId))
    .orderBy(desc(appUsers.createdAt));

  const userIds = userRows.map((u) => u.id);

  const activeRoles =
    userIds.length === 0
      ? []
      : await db
          .select({
            userId: appUserRoles.userId,
            roleKey: appUserRoles.roleKey,
            isPrimary: appUserRoles.isPrimary,
            grantedAt: appUserRoles.grantedAt,
          })
          .from(appUserRoles)
          .where(
            and(
              eq(appUserRoles.isActive, true),
              inArray(appUserRoles.userId, userIds),
            ),
          );

  const rolesByUser = new Map<string, Array<{ roleKey: string; isPrimary: boolean }>>();
  for (const r of activeRoles) {
    const arr = rolesByUser.get(r.userId) ?? [];
    arr.push({ roleKey: r.roleKey, isPrimary: r.isPrimary });
    rolesByUser.set(r.userId, arr);
  }

  // Internal (user_roles) grants — the /dashboard cabinets — scoped to org users.
  const internalRoleRows =
    userIds.length === 0
      ? []
      : await db
          .select({ userId: userRoles.userId, key: roles.key })
          .from(userRoles)
          .innerJoin(roles, eq(roles.id, userRoles.roleId))
          .where(inArray(userRoles.userId, userIds));

  const internalRolesByUser = new Map<string, string[]>();
  for (const r of internalRoleRows) {
    const arr = internalRolesByUser.get(r.userId) ?? [];
    if (!arr.includes(r.key)) arr.push(r.key);
    internalRolesByUser.set(r.userId, arr);
  }

  const pendingInvitations = await db
    .select()
    .from(teamInvitations)
    .where(
      and(
        eq(teamInvitations.status, "pending"),
        eq(teamInvitations.organizationId, orgId),
      ),
    )
    .orderBy(desc(teamInvitations.createdAt));

  const activeMemberCount = userRows.filter(
    (u) => u.status === "active",
  ).length;

  const initials = (name: string) =>
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w.charAt(0))
      .join("")
      .toUpperCase();
  const people = [...userRows].sort((a, b) => Number(b.status === "active") - Number(a.status === "active"));

  return (
    <div className="work">
      {head(
        <Link href="/dashboard/settings/roles/matrix" className="btn btn-ghost">
          What roles can do
        </Link>,
      )}
      <div className="stock-cols">
        <div className="work">
          {pendingInvitations.length > 0 && (
            <WorkCard title="Waiting for an answer" count={pendingInvitations.length}>
              <ul className="stays team">
                {pendingInvitations.map((inv) => (
                  <li key={inv.id}>
                    <span className="face" data-wait aria-hidden>
                      {inv.email.charAt(0).toUpperCase()}
                    </span>
                    <div className="who">
                      <b>{inv.email}</b>
                      <small>{staffRoleLabel(inv.internalRoleKey, inv.roleKey)}</small>
                    </div>
                    <div className="when">
                      <b>Until {stayDay(baliDate(inv.expiresAt))}</b>
                      <small>
                        {inv.lastEmailSentAt ? `sent ${stayDay(baliDate(inv.lastEmailSentAt))}` : "not sent yet"}
                        {inv.resentCount > 0 ? `, sent again ${inv.resentCount} ${inv.resentCount === 1 ? "time" : "times"}` : ""}
                      </small>
                    </div>
                    <div className="quiet-acts">
                      <TeamRowActions kind="invitation" invitationId={inv.id} />
                    </div>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}

          <WorkCard title="People" count={userRows.length} note={activeMemberCount < userRows.length ? `${activeMemberCount} with access` : undefined}>
            <ul className="stays team">
              {people.map((u) => {
                const state = STATE[u.status] ?? { label: humanize(u.status), tone: "quiet" as Tone };
                const names = [
                  ...(internalRolesByUser.get(u.id) ?? []),
                  ...(rolesByUser.get(u.id) ?? []).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)).map((r) => r.roleKey),
                ].map((k) => humanize(k));
                const roleNames = [...new Set(names)];
                return (
                  <li key={u.id} data-past={u.status === "active" ? undefined : true}>
                    <span className="face" aria-hidden>
                      {initials(u.fullName)}
                    </span>
                    <div className="who">
                      <Link href={`/dashboard/settings/team/${u.id}`}>{u.fullName}</Link>
                      <small>{u.email}</small>
                    </div>
                    <div className="when">
                      <b>{roleNames.length > 0 ? roleNames.join(", ") : "No role yet"}</b>
                      <small>since {stayDay(baliDate(u.createdAt))}</small>
                    </div>
                    <div className="quiet-acts">
                      <StateDot tone={state.tone}>{state.label}</StateDot>
                      <TeamRowActions kind="user" userId={u.id} currentStatus={u.status} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </WorkCard>
        </div>

        <WorkCard title="Add a person">
          <p className="case-none">Everyone gets their own login: right away with a temporary password, or by a link that works for 7 days.</p>
          <div className="team-add">
            <AddStaffForm product="mgmt" canGrantAdmin={Boolean(ctx.isOrgAdmin || ctx.isSuperAdmin)} />
          </div>
        </WorkCard>
      </div>
    </div>
  );
}

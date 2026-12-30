import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { AccessList } from "@/components/admin/access-list";
import { DbStatusNotice } from "@/components/admin/db-status";
import { GrantForm } from "@/components/admin/grant-form";
import { getDb } from "@/lib/db/client";
import { appUsers, roles, userRoles } from "@/lib/db/schema/identity";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { safeList } from "@/features/system/db-health";
import { listAccessGrantsForAppUser } from "@/features/access-grants/services";
import { listOwners } from "@/features/owners/services";
import { roleName } from "@/features/team/role-name";
import { showDate } from "@/lib/display";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Login" };
export const dynamic = "force-dynamic";

export default async function UserProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const db = getDb();

  if (!db) {
    return (
      <div className="work">
        <WorkHead crumb={{ href: "/dashboard/settings/users", label: "Logins" }} title="Login" />
        <DbStatusNotice />
      </div>
    );
  }

  // IDOR fix (defect 1): org-scope the user lookup to the caller's org.
  const ctx = await getCurrentUserContext();
  const orgId = ctx.appUser?.organizationId ?? null;
  const userResult = await safeList("getUserById", () =>
    db
      .select()
      .from(appUsers)
      .where(
        orgId
          ? and(eq(appUsers.id, id), eq(appUsers.organizationId, orgId))
          : eq(appUsers.id, id),
      )
      .limit(1),
  );
  const user = userResult.value[0];
  if (!user) notFound();
  if (orgId && user.organizationId !== orgId) notFound();

  const userRoleResult = await safeList("getUserRoles", () =>
    db
      .select({ key: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, id)),
  );
  const userRoleRows = userRoleResult.value;

  const [grants, owners] = await Promise.all([listAccessGrantsForAppUser(id), listOwners()]);
  const open = grants.filter((g) => g.status === "active");
  const roleNames = userRoleRows.map((r) => roleName(r.key));

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/settings/users", label: "Logins" }}
        title={user.fullName}
        lead={user.email}
        actions={
          <Link href={`/dashboard/settings/team/${user.id}`} className="btn btn-secondary">
            Change role
          </Link>
        }
      />
      <DbStatusNotice />
      <FigureStrip
        lead={{
          label: "This login",
          value: user.status !== "active" ? "Closed" : user.authUserId ? <span className="figs-words">Can sign in</span> : <span className="figs-words">No password yet</span>,
          sub: `Added ${showDate(user.createdAt)}`,
        }}
        rest={[
          { label: "Role", value: <span className="figs-words">{roleNames.length > 0 ? roleNames.join(", ") : "No role"}</span>, sub: roleNames.length > 0 ? "Decides which sections open" : "Sees only owner cabinets, if any" },
          { label: "Owner cabinets open", value: open.length, sub: open.length > 0 ? open.map((g) => g.ownerName).slice(0, 3).join(", ") : "None", tone: open.length > 0 ? "ok" : undefined },
        ]}
      />
      <div className="stock-cols cols-top">
        <WorkCard title="Owner cabinets" count={grants.length || undefined}>
          {grants.length === 0 ? (
            <p className="case-none">This login does not open any owner&apos;s cabinet. Staff do not need one: they see owners by their role.</p>
          ) : (
            <AccessList grants={grants} by="login" />
          )}
        </WorkCard>
        <WorkCard title="Open a cabinet">
          <GrantForm fixedAppUserId={user.id} owners={owners.map((o) => ({ id: o.id, label: o.displayName }))} />
        </WorkCard>
      </div>
    </div>
  );
}

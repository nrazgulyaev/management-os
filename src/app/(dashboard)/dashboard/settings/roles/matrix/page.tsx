/**
 * Role-access "who-sees-what" matrix (P0 design-live gap; Keystone mock
 * `cc-functional-handoff/cabinets/new/Keystone.html` → RBAC view).
 *
 * A cabinet × role grid over the canonical roles in
 * `permission-matrix.ts`. Each cell is the role's read access to a cabinet;
 * the default comes from ROLE_CAPABILITIES["{cabinet}.read"], with persisted
 * (org, cabinet, role) overrides layered on top — the SAME
 * `effectiveAccess()` mapping `requireCabinetAccess` / the sidebar filter
 * use, so what this grid shows is exactly what the nav and route gates do.
 *
 * Viewing is open to anyone with settings access (like its neighbours —
 * team, users, security): every `CabinetGate` denial screen links here, so
 * a non-admin must be able to see WHY their role is gated. Their own role
 * column is highlighted. Editing stays gated to `roles.assign`
 * (super_admin) — enforced both here (readOnly grid) and inside the action.
 */

import type { Metadata } from "next";
import { WorkHead } from "@/components/dashboard/work-page";
import { EmptyState } from "@/components/ui/empty-state";
import { getDb } from "@/lib/db/client";
import {
  getCurrentUserContext,
  hasPermission,
} from "@/features/auth/permissions";
import type { RoleKey } from "@/features/auth/permission-matrix";
import { getRoleAccessOverrides } from "@/features/keystone/services";
import {
  MATRIX_CABINETS,
  MATRIX_ROLES,
  defaultAccess,
  cellKey,
} from "@/features/keystone/matrix";
import { MatrixEditor, type InitialOverride } from "./matrix-editor";

export const metadata: Metadata = { title: "Roles · Settings" };
export const dynamic = "force-dynamic";

export default async function RoleMatrixPage() {
  const head = (
    <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="What each role opens" lead="Choose a role and see its sections. A company administrator always sees everything, so it is not in the list." />
  );
  if (!getDb()) {
    return (
      <div className="work">
        {head}
        <EmptyState title="Roles cannot be shown now" description="The database is not connected yet." />
      </div>
    );
  }

  // Viewing is open like its settings neighbours (team/users/security carry
  // no extra read gate) — the CabinetGate denial screen links here, so the
  // matrix itself must never lock a gated role out. Editing stays admin-only.
  const ctx = await getCurrentUserContext();
  const canEdit = hasPermission(ctx, "roles.assign");

  // Highlight the viewer's own role column(s). Super admin / demo mode are
  // always all-access and aren't matrix columns — flagged in copy instead.
  const allAccess = ctx.mode === "demo" || ctx.isSuperAdmin || ctx.isOrgAdmin === true;
  const viewerRoles = allAccess
    ? []
    : MATRIX_ROLES.filter((r) => (ctx.roles as RoleKey[]).includes(r));
  const orgId = ctx.appUser?.organizationId ?? "";
  const overrideMap = orgId
    ? await getRoleAccessOverrides(orgId)
    : new Map<string, boolean>();

  // Reduce to only the cells that DIFFER from code defaults — the client
  // rebuilds the full grid from defaults and applies these on top.
  const initialOverrides: InitialOverride[] = [];
  for (const c of MATRIX_CABINETS) {
    for (const r of MATRIX_ROLES) {
      const k = cellKey(c.key, r);
      if (overrideMap.has(k)) {
        const val = overrideMap.get(k)!;
        if (val !== defaultAccess(c.key, r)) {
          initialOverrides.push({ cabinet: c.key, roleKey: r, canAccess: val });
        }
      }
    }
  }

  return (
    <div className="work">
      {head}
      <MatrixEditor initialOverrides={initialOverrides} readOnly={!canEdit} viewerRoles={viewerRoles} />
    </div>
  );
}

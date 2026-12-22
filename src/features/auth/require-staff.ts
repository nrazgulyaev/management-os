import "server-only";

import { getScopedOrgId } from "./org-context";
import { AuthorizationError } from "./permissions";
import { currentUserIsStaff } from "./products-access";

/**
 * A server action of the back office may be run by staff of the organisation,
 * or by a job working inside `runWithOrgContext`. Portal accounts (investor,
 * buyer, owner) belong to an organisation too, so `requireOrgId()` alone does
 * not keep them out.
 */
export async function requireOrgStaff(): Promise<void> {
  if (getScopedOrgId()) return;
  if (!(await currentUserIsStaff())) throw new AuthorizationError("Internal access required");
}

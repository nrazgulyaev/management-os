import "server-only";

import { cache } from "react";
import {
  hasPermission as hasPermissionImpl,
  type CurrentUserContext,
  type RoleKey,
} from "./permission-matrix";
import { getBaseUserContext } from "./base-context";
import { getActiveImpersonation } from "@/features/impersonation/active";
import {
  assertWritableContext,
  overlayImpersonation,
} from "@/features/impersonation/resolve-pure";

import { ACCESS_DENIED_DIGEST } from "@/lib/errors/digests";

export type { CurrentUserContext, RoleKey };
export { hasPermissionImpl as hasPermission };

/**
 * The current user's context. Stage 10.7 Phase 4 #6: while a verified
 * platform operator is "viewing as customer" (signed cookie + live session
 * row + current allowlist membership — see features/impersonation) the
 * returned `appUser.organizationId` is the TARGET org and `impersonation`
 * is set, so `requireOrgId()` and every `ctx.appUser.organizationId` reader
 * transparently resolves the customer's data. Otherwise identical to the
 * real user's context (`getBaseUserContext`, React-cached per request —
 * see base-context.ts for the original B.2-fix rationale).
 */
export const getCurrentUserContext = cache(
  async function getCurrentUserContext(): Promise<CurrentUserContext> {
    const base = await getBaseUserContext();
    if (base.mode === "demo" || !base.appUser) return base;
    const active = await getActiveImpersonation();
    return overlayImpersonation(base, active);
  },
);

export class AuthorizationError extends Error {
  readonly code = "UNAUTHORIZED";
  // Next.js hides server error messages in production but keeps a preset
  // digest, which is how the error screen knows this was a permission refusal.
  readonly digest = ACCESS_DENIED_DIGEST;
  constructor(message = "Not authorised") {
    super(message);
  }
}

export async function requireInternalUser(): Promise<CurrentUserContext> {
  const ctx = await getCurrentUserContext();
  if (ctx.mode === "demo") return ctx;
  if (!ctx.isInternal) throw new AuthorizationError("Internal access required");
  return ctx;
}

export async function requirePermission(permission: string): Promise<CurrentUserContext> {
  const ctx = await getCurrentUserContext();
  if (ctx.mode === "demo") return ctx;
  // Read-only "view as customer": refuse mutating permission keys centrally.
  // `.read` / `.read_public` / `.manage` pass — `.manage` also gates plenty of
  // pure read pages; its POSTs are refused by the middleware write gate.
  if (ctx.impersonation && !/\.(read|read_public|manage)$/.test(permission)) {
    assertWritableContext(ctx);
  }
  if (!hasPermissionImpl(ctx, permission)) {
    throw new AuthorizationError(`Missing permission: ${permission}`);
  }
  return ctx;
}

export async function canManageEntity(
  entity:
    | "project"
    | "villa"
    | "owner"
    | "share"
    | "booking"
    | "channel"
    | "guest"
    | "document"
    | "user",
): Promise<boolean> {
  const ctx = await getCurrentUserContext();
  const map: Record<string, string> = {
    project: "projects.write",
    villa: "villas.write",
    owner: "owners.write",
    share: "shares.write",
    booking: "bookings.write",
    channel: "channels.write",
    guest: "guests.write",
    document: "documents.write",
    user: "users.write",
  };
  return hasPermissionImpl(ctx, map[entity]);
}

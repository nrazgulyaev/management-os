import "server-only";

import { mustChangePassword } from "@/features/team/product-staff-roles";
import { allowedProductsFromMetadata } from "./demo-read-only-pure";
import { getOrgBillingAccess } from "@/features/billing/access";
import { cache } from "react";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db/client";
import { organizations } from "@/lib/db/schema/saas";
import { appUserRoles } from "@/lib/db/schema/role-cabinets";
import { getCurrentAuthUser } from "@/lib/supabase/server";
import {
  coerceProductSlugs,
  PRODUCT_HOME,
  type ProductSlug,
} from "@/lib/products";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getCurrentAppUser } from "@/features/auth/current-user";
import {
  decideProductAccess,
  landingPathFor,
  portalAllowedForProducts,
  type PortalKind,
  type ProductAccessOutcome,
} from "./products-access-pure";

// Re-export the pure helpers so call sites have a single import path.
export { decideProductAccess, landingPathFor };
export type { ProductAccessOutcome };

/**
 * Stage 10.H — Per-product access read + enforcement.
 *
 * `getProductsEnabledForCurrentUser()` resolves the current user's
 * organization → `products_enabled text[]`. Returns null when no
 * signed-in user / no DB.
 *
 * `enforceProductAccess(product)` is the layout-level guard. It calls
 * the helper, applies the super_admin / internal / demo bypass rules,
 * and `redirect()`s when the org doesn't have access. Used by both
 * Mgmt OS + Dev OS layouts.
 *
 * Why a layout guard instead of edge middleware: the Edge runtime
 * can't easily query Postgres, and middleware-level redirects can't
 * surface a friendly inline message without a separate page. The
 * layout sits server-side per request and already has DB access.
 */

/**
 * Stage 10.6.B.2-fix — wrapped in React's `cache()` so the layout +
 * any subsequent server-component caller share ONE DB roundtrip
 * within a single request. Combined with the `cache()` wrap on
 * getCurrentUserContext, the layout-level enforceProductAccess call
 * goes from 5 DB queries down to 2 (auth + roles join + organizations
 * lookup, deduped per request).
 */
export const getProductsEnabledForCurrentUser = cache(
  async function getProductsEnabledForCurrentUser(): Promise<
    ProductSlug[] | null
  > {
    const me = await getCurrentAppUser();
    if (!me) return null;
    const db = getDb();
    if (!db) return null;

    // PERF: getCurrentAppUser() already returns organizationId (NOT NULL in
    // v0071+), so the previous re-SELECT of appUsers.organizationId here was a
    // redundant DB round-trip on every layout render. Use me.organizationId
    // directly — one query instead of two.
    if (!me.organizationId) return null;

    const [org] = await db
      .select({ productsEnabled: organizations.productsEnabled })
      .from(organizations)
      .where(eq(organizations.id, me.organizationId))
      .limit(1);

    return coerceProductSlugs(org?.productsEnabled);
  },
);

/**
 * Whether to show the Mgmt ↔ Dev product switcher in the shell topbar.
 *
 * The switcher only makes sense — and should only appear — when BOTH of the
 * following hold:
 *   1. the user's organization has BOTH products enabled (mgmt + dev), and
 *   2. the user is the main administrator (super_admin).
 *
 * A single-product org (mgmt-only or dev-only) has nowhere to switch to, and a
 * non-admin in a dual-product org shouldn't be hopping between platforms — so in
 * every other case the switcher is hidden. Reuses the cache()'d context +
 * products reads, so it adds no extra DB round-trip per request.
 */
export async function canUseAppSwitcher(): Promise<boolean> {
  const ctx = await getCurrentUserContext();
  if (!ctx.appUser || !(ctx.isSuperAdmin || ctx.isOrgAdmin)) return false;
  const productsEnabled = await getProductsEnabledForCurrentUser();
  if (!productsEnabled) return false;
  return productsEnabled.includes("mgmt") && productsEnabled.includes("dev");
}

/**
 * Products enabled for a given organisation (portal sessions that are not
 * resolved through app_users — e.g. buyers — pass their org explicitly).
 */
export async function getProductsEnabledForOrg(
  organizationId: string,
): Promise<ProductSlug[] | null> {
  const db = getDb();
  if (!db) return null;
  const [org] = await db
    .select({ productsEnabled: organizations.productsEnabled })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return org ? coerceProductSlugs(org.productsEnabled) : null;
}

/**
 * Portal-level product gate: owner portal needs Management OS, investor and
 * buyer portals need Development OS. Redirects to /no-product-access when the
 * account's organisation has not bought that product. Platform operators
 * (verified super admins) pass, so support can still look at any portal.
 */
export async function enforcePortalProduct(
  portal: PortalKind,
  organizationId?: string | null,
): Promise<void> {
  const ctx = await getCurrentUserContext();
  if (ctx.mode === "demo" || ctx.isSuperAdmin) return;
  const orgId = organizationId ?? ctx.appUser?.organizationId ?? null;
  // Stage 6 — client portals close together with the company.
  if (orgId) await enforceBillingAccess(orgId);
  const products = organizationId
    ? await getProductsEnabledForOrg(organizationId)
    : await getProductsEnabledForCurrentUser();
  if (!portalAllowedForProducts(portal, products)) {
    redirect(`/no-product-access?from=${portal}-portal&reason=product_not_enabled`);
  }
}

/**
 * Layout-level enforcement. Call from Mgmt OS / Dev OS root layouts.
 * - Demo mode + super_admin / audit-bot: always allowed (no redirect).
 * - No signed-in user: pass through (the existing auth-guard surfaces
 *   render the sign-in CTA / dashboard skeleton).
 * - Org has access: pass through.
 * - Org has access to a different product: 308 redirect to that
 *   product's home.
 * - Org has zero products: redirect to /no-product-access.
 */
export async function enforceProductAccess(product: ProductSlug): Promise<void> {
  const ctx = await getCurrentUserContext();

  // SEC-1 (Stage 10.7 audit) — anonymous visitors used to pass through
  // here and the pages rendered the internal org's data via the
  // requireOrgId() fallback. Now: no session → /login; a session without
  // an app user (deleted / never provisioned) → /no-product-access so the
  // login page cannot loop. Demo mode (no DB) keeps passing through.
  if (!ctx.appUser) {
    if (ctx.mode === "demo") return;
    const authUser = await getCurrentAuthUser();
    if (authUser) redirect(`/no-product-access?from=${product}&reason=no_account`);
    redirect("/login");
  }

  // Stage 2 — a login created with a temporary password must choose its own
  // password before using any product.
  if (ctx.mode !== "demo" && mustChangePassword(await getCurrentAuthUser())) {
    redirect("/reset-password?first=1");
  }

  // Stage 5 — a login may be limited to some products (demo logins show one
  // product each). app_metadata is service-role-only, so this is trusted.
  if (ctx.mode !== "demo" && !ctx.isSuperAdmin) {
    const allowed = allowedProductsFromMetadata((await getCurrentAuthUser())?.app_metadata);
    if (allowed && !allowed.includes(product)) {
      const alt = allowed.find((p): p is ProductSlug => p === "mgmt" || p === "dev");
      redirect(alt ? PRODUCT_HOME[alt] : `/no-product-access?from=${product}&reason=product_not_enabled`);
    }
  }

  // SEC-3 — investor / owner portal accounts live in the same org as the
  // staff, and the gate below only checks the org's products. Require an
  // actual staff role: an internal role (user_roles) or an active cabinet
  // role (app_user_roles). Portal-only accounts have neither.
  if (!ctx.isSuperAdmin && !ctx.isOrgAdmin && !ctx.isInternal && !(await hasActiveCabinetRole(ctx.appUser.id))) {
    redirect(`/no-product-access?from=${product}&reason=no_staff_role`);
  }

  // Stage 6 — unpaid company: after the 7-day grace everything is closed.
  // Platform operators (incl. "view as customer") pass to fix it.
  if (!ctx.isSuperAdmin) await enforceBillingAccess(ctx.appUser.organizationId);

  const productsEnabled = await getProductsEnabledForCurrentUser();
  const decision = decideProductAccess({
    product,
    productsEnabled,
    isSuperAdmin: ctx.isSuperAdmin,
    isDemoMode: ctx.mode === "demo",
  });

  if (decision.allowed) return;

  // Sprint 3c — stamp `?from=<product>&reason=…` so the destination
  // layout can surface a "you lost access to X" banner (e.g. Bundle
  // → Mgmt-only customer who just got bumped off /development-os).
  // Stage 10.H's existing redirect target picks the first alternative
  // product the org still has access to; we just enrich the URL.
  if (decision.alternativeProducts.length > 0) {
    const alt = decision.alternativeProducts[0];
    redirect(
      `${PRODUCT_HOME[alt]}?from=${product}&reason=${decision.reason ?? "product_not_enabled"}`,
    );
  }
  redirect(`/no-product-access?from=${product}`);
}


/**
 * SEC-3 — does this app user hold any active cabinet (staff) role?
 * Cabinet-only staff (e.g. cfo_accountant, qs_analyst, site_supervisor,
 * self-signup tenant admins) have no `user_roles` row, so `isInternal`
 * alone would lock them out.
 */
const hasActiveCabinetRole = cache(async (appUserId: string): Promise<boolean> => {
  const db = getDb();
  if (!db) return true;
  const rows = await db
    .select({ id: appUserRoles.id })
    .from(appUserRoles)
    .where(and(eq(appUserRoles.userId, appUserId), eq(appUserRoles.isActive, true)))
    .limit(1);
  return rows.length > 0;
});

/**
 * SEC-1 / SEC-3 — true when the signed-in user is staff of their org
 * (super admin, an internal role, or an active cabinet role). API routes
 * that serve org data use this instead of trusting the requireOrgId()
 * anonymous fallback.
 */
export async function currentUserIsStaff(): Promise<boolean> {
  const ctx = await getCurrentUserContext();
  if (ctx.mode === "demo") return true;
  if (!ctx.appUser) return false;
  if (ctx.isSuperAdmin || ctx.isOrgAdmin || ctx.isInternal) return true;
  return hasActiveCabinetRole(ctx.appUser.id);
}

/** Stage 6 — redirect to the lock screen when the company's access is closed. */
async function enforceBillingAccess(organizationId: string | null | undefined): Promise<void> {
  if (!organizationId) return;
  const access = await getOrgBillingAccess(organizationId);
  if (access?.state === "locked") redirect("/billing-locked");
}

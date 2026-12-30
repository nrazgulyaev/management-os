"use server";

/**
 * Stage 3 — company switcher. Selects which of the caller's OWN memberships
 * (app_users rows of the same login) is active. The cookie is only a
 * selector: the resolver re-checks it against the login's rows on every
 * request, so a forged value can never grant access to another company.
 */

import { anyMembershipMfaPending, getMyMemberships, setActiveOrgCookie } from "./active-membership";
import { currentPlatform, currentPlatformHome } from "./landing";
import { getProductsEnabledForOrg } from "./products-access";
import { landingPathFor } from "./products-access-pure";

export type SwitchOrgResult = { ok: true; href: string } | { ok: false; error: string };

export async function switchOrganizationAction(organizationId: string): Promise<SwitchOrgResult> {
  if (typeof organizationId !== "string" || organizationId.length > 64) {
    return { ok: false, error: "Invalid company." };
  }
  const rows = await getMyMemberships();
  const row = rows.find(
    (r) => r.organizationId === organizationId && (r.status === "active" || r.status === "invited"),
  );
  if (!row) return { ok: false, error: "You are not a member of that company." };

  // Never let a switch sidestep a pending second-factor challenge.
  if (await anyMembershipMfaPending()) {
    return { ok: false, error: "Finish two-factor verification first." };
  }
  await setActiveOrgCookie(organizationId);

  // Stay in the system of this address; one address for both (localhost) picks by product.
  if (await currentPlatform()) return { ok: true, href: await currentPlatformHome() };
  return { ok: true, href: landingPathFor(await getProductsEnabledForOrg(organizationId)) };
}

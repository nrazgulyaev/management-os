import "server-only";

import { inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { organizations } from "@/lib/db/schema/saas";
import { getActiveAppUserRow, getMyMemberships } from "@/features/auth/active-membership";
import { currentPlatform } from "@/features/auth/landing";
import { CompanySwitcherMenu } from "./company-switcher-menu";

/**
 * Stage 3 — "one login, several companies". Rendered in the product
 * topbars; shows nothing unless the login belongs to 2+ companies that use
 * the system of this address. Switching stays on this address.
 */
export async function CompanySwitcher() {
  const rows = (await getMyMemberships()).filter(
    (r) => r.status === "active" || r.status === "invited",
  );
  if (rows.length < 2) return null;
  const db = getDb();
  if (!db) return null;
  const orgs = await db
    .select({ id: organizations.id, name: organizations.name, products: organizations.productsEnabled })
    .from(organizations)
    .where(inArray(organizations.id, rows.map((r) => r.organizationId)));
  const active = await getActiveAppUserRow();
  const platform = await currentPlatform();
  const product = platform === "management" ? "mgmt" : platform === "development" ? "dev" : null;
  const options = orgs
    .filter((o) => !product || o.id === active?.organizationId || o.products?.includes(product))
    .map((o) => ({ id: o.id, name: o.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (options.length < 2) return null;
  return <CompanySwitcherMenu options={options} activeId={active?.organizationId ?? null} />;
}

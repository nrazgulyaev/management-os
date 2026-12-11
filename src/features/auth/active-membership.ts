import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { appUsers } from "@/lib/db/schema/identity";
import { getCurrentAuthUser } from "@/lib/supabase/server";
import { ACTIVE_ORG_COOKIE, pickActiveMembership } from "./active-org-pure";

type AppUserRow = typeof appUsers.$inferSelect;

/** All app_users rows (one per organisation) of the signed-in login. */
export const getMyMemberships = cache(async (): Promise<AppUserRow[]> => {
  const auth = await getCurrentAuthUser();
  const db = getDb();
  if (!auth || !db) return [];
  return db
    .select()
    .from(appUsers)
    .where(eq(appUsers.authUserId, auth.id))
    .orderBy(asc(appUsers.createdAt));
});

async function readCookieOrg(): Promise<string | null> {
  try {
    return (await cookies()).get(ACTIVE_ORG_COOKIE)?.value ?? null;
  } catch {
    return null; // outside a request scope
  }
}

/**
 * The app_users row the signed-in login is acting as right now (the company
 * picked in the switcher, else the default). Every "who am I" resolver
 * (base-context, current-user) goes through this.
 */
export const getActiveAppUserRow = cache(async (): Promise<AppUserRow | null> => {
  const rows = await getMyMemberships();
  return pickActiveMembership(rows, await readCookieOrg());
});

/** Persist the switcher choice (same cross-subdomain scope as the session). */
export async function setActiveOrgCookie(organizationId: string): Promise<void> {
  const prod = process.env.VERCEL_ENV === "production";
  (await cookies()).set(ACTIVE_ORG_COOKIE, organizationId, {
    httpOnly: true,
    sameSite: "lax",
    secure: prod,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    ...(prod ? { domain: ".arconique.com" } : {}),
  });
}

/** True while ANY membership of this login is mid MFA challenge. */
export async function anyMembershipMfaPending(): Promise<boolean> {
  const { hasValidMfaPendingMarker } = await import(
    "@/features/security-baseline/mfa-pending-marker"
  );
  for (const r of await getMyMemberships()) {
    if (await hasValidMfaPendingMarker(r.id)) return true;
  }
  return false;
}

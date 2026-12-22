import "server-only";

import { cache } from "react";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgBranding } from "@/lib/db/schema/org-branding";
import { guestStayTokens } from "@/lib/db/schema/guest-stays";
import { directBookingHolds } from "@/lib/db/schema/direct-booking";
import { projects, villas } from "@/lib/db/schema/projects";
import { hashHoldToken } from "@/features/direct-booking/token";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { hashStayToken } from "@/features/guest-stays/token";
import { brandFromRow, defaultBrand, type OrgBrand } from "./branding-pure";

/**
 * Read the branding of ONE organization. Callers must derive `organizationId`
 * from a trusted server-side source (portal session / entity row / auth user),
 * NEVER from a query param or client input. Any failure falls back to the
 * default Arconique look — branding must never break a portal page.
 */
export const getOrgBranding = cache(async (organizationId: string | null | undefined): Promise<OrgBrand> => {
  if (!organizationId) return defaultBrand();
  try {
    const db = getDb();
    if (!db) return defaultBrand();
    const [row] = await db
      .select({
        displayName: orgBranding.displayName,
        logoUrl: orgBranding.logoUrl,
        logoMime: orgBranding.logoMime,
        accentHex: orgBranding.accentHex,
        supportEmail: orgBranding.supportEmail,
        supportPhone: orgBranding.supportPhone,
        legalName: orgBranding.legalName,
        showPoweredBy: orgBranding.showPoweredBy,
      })
      .from(orgBranding)
      .where(eq(orgBranding.organizationId, organizationId))
      .limit(1);
    return brandFromRow(row);
  } catch {
    return defaultBrand();
  }
});

/** Owner / signed-in portal viewers: the viewer's own org (from the auth user). */
export async function getViewerOrgBranding(): Promise<OrgBrand> {
  const user = await getCurrentAppUser().catch(() => null);
  return getOrgBranding(user?.organizationId ?? null);
}

/** Guest stay app: the org that issued the stay token (token hash lookup). */
export const getStayTokenBranding = cache(async (token: string): Promise<OrgBrand> => {
  if (!token || token === "demo" || token.length > 256) return defaultBrand();
  try {
    const db = getDb();
    if (!db) return defaultBrand();
    const [row] = await db
      .select({ organizationId: guestStayTokens.organizationId })
      .from(guestStayTokens)
      .where(eq(guestStayTokens.tokenHash, hashStayToken(token)))
      .limit(1);
    return getOrgBranding(row?.organizationId ?? null);
  } catch {
    return defaultBrand();
  }
});

/** Public direct-booking hold pages: the org that owns the held villa. */
export const getHoldTokenBranding = cache(async (token: string): Promise<OrgBrand> => {
  if (!token || token.length > 256) return defaultBrand();
  try {
    const db = getDb();
    if (!db) return defaultBrand();
    const [row] = await db
      .select({ holdOrg: directBookingHolds.organizationId, villaOrg: projects.organizationId })
      .from(directBookingHolds)
      .leftJoin(villas, eq(villas.id, directBookingHolds.villaId))
      .leftJoin(projects, eq(projects.id, villas.projectId))
      .where(eq(directBookingHolds.holdTokenHash, hashHoldToken(token)))
      .limit(1);
    return getOrgBranding(row?.holdOrg ?? row?.villaOrg ?? null);
  } catch {
    return defaultBrand();
  }
});

/** Raw stored row for the settings form (own org only — callers pass requireOrgId()). */
export async function getOrgBrandingRaw(organizationId: string) {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({
      displayName: orgBranding.displayName,
      logoUrl: orgBranding.logoUrl,
      logoMime: orgBranding.logoMime,
      accentHex: orgBranding.accentHex,
      supportEmail: orgBranding.supportEmail,
      supportPhone: orgBranding.supportPhone,
      legalName: orgBranding.legalName,
      showPoweredBy: orgBranding.showPoweredBy,
    })
    .from(orgBranding)
    .where(eq(orgBranding.organizationId, organizationId))
    .limit(1);
  return row ?? null;
}

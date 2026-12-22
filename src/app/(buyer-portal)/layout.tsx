import type { Metadata } from "next";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { brandedLayoutMetadata } from "@/lib/branding/portal-metadata";
import { OrgBrandingScope } from "@/components/branding/org-branding";

export async function generateMetadata(): Promise<Metadata> {
  const session = await getBuyerSession().catch(() => null);
  return brandedLayoutMetadata(
    await getOrgBranding(session?.organizationId),
    {
      title: "Arconique Buyer Portal",
      description: "Curated villa progress + payments view for Arconique villa buyers.",
    },
    "Buyer Portal",
  );
}

/**
 * Route-group layout for `/buyer-portal/*`. Distinct visual treatment
 * from the internal `/development-os/*` shell and the `/investor-portal/*`
 * — buyers get a warm villa-tone background that's neither operator nor
 * investor.
 *
 * The `data-product="management"` attribute is what makes the handoff
 * design-system CSS resolve: without a `[data-product]` ancestor the
 * Layer-B palette tokens (`--canvas`, `--surface`, `--ink`, …) never get
 * a value, so primitives render unstyled. The buyer portal has no
 * dedicated palette block in tokens.css, so it borrows the warm-cream
 * `management`/`owner` palette — the closest existing match. The
 * background then resolves via the `bg-canvas` token instead of a
 * hardcoded hex.
 */
export default async function BuyerPortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // White-label accent from the signed-in buyer's own org; login page = default.
  const session = await getBuyerSession().catch(() => null);
  const brand = await getOrgBranding(session?.organizationId);
  return (
    <div
      data-product="management"
      className="min-h-screen bg-canvas text-ink antialiased"
    >
      <OrgBrandingScope brand={brand}>{children}</OrgBrandingScope>
    </div>
  );
}

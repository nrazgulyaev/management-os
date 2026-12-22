import { getStayTokenBranding } from "@/lib/branding/branding-queries";
import { brandedLayoutMetadata } from "@/lib/branding/portal-metadata";
import { OrgBrandingScope } from "@/components/branding/org-branding";

/**
 * White-label accent for the guest stay app. The org is resolved from the stay
 * token's own row (never a query param); unknown / demo tokens get the default look.
 */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  return brandedLayoutMetadata(await getStayTokenBranding((await params).token), {}, "");
}

export default async function StayTokenLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const brand = await getStayTokenBranding(token);
  return <OrgBrandingScope brand={brand}>{children}</OrgBrandingScope>;
}

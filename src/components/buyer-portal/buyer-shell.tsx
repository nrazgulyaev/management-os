import { BrandFooter, BrandLogo } from "@/components/branding/org-branding";
import { Logo } from "@/components/brand/logo";
import { PortalFrame, type PortalSection } from "@/components/layout/portal-frame";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { getOrgBranding } from "@/lib/branding/branding-queries";

const SECTIONS: PortalSection[] = [
  { label: "Home", items: [{ href: "/buyer-portal/dashboard", label: "Home" }] },
  { label: "My villas", items: [{ href: "/buyer-portal/units", label: "My villas" }] },
  { label: "Progress", items: [{ href: "/buyer-portal/reports", label: "Progress reports" }] },
  {
    label: "Purchase",
    items: [
      { href: "/buyer-portal/payments", label: "Payments" },
      { href: "/buyer-portal/contract", label: "Contract" },
      { href: "/buyer-portal/selections", label: "Selections" },
    ],
  },
  {
    label: "Documents",
    items: [
      { href: "/buyer-portal/documents", label: "Documents" },
      { href: "/buyer-portal/kyc", label: "Verification" },
    ],
  },
];

/**
 * Buyer portal shell: same frame as the investor portal, buyer wording.
 * Buyers never see internal jargon (no "Development OS", no "Capital
 * account", no "Wallet").
 */
export async function BuyerShell({
  buyerName,
  buyerCode,
  children,
}: {
  buyerName: string;
  buyerCode: string;
  children: React.ReactNode;
}) {
  // White-label: org of the signed-in buyer's own row (never a param).
  const session = await getBuyerSession().catch(() => null);
  const brand = await getOrgBranding(session?.organizationId);
  const home = "/buyer-portal/dashboard";
  return (
    <PortalFrame
      brand={
        <BrandLogo
          brand={brand}
          href={home}
          subtitle="Buyer portal"
          title="Buyer portal"
          fallback={<Logo href={home} subtitle="Buyer portal" title="Arconique buyer portal" />}
        />
      }
      personName={buyerName}
      personMeta={buyerCode}
      initials={buyerName
        .split(/\s+/)
        .map((w) => w[0])
        .filter(Boolean)
        .slice(0, 2)
        .join("")
        .toUpperCase()}
      sections={SECTIONS}
      footer={<BrandFooter brand={brand} />}
    >
      <div className="flex flex-col gap-6">{children}</div>
    </PortalFrame>
  );
}

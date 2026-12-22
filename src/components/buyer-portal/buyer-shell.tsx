import Link from "next/link";
import {
  Home,
  Building,
  FileText,
  CreditCard,
  Folder,
  FileSignature,
  ShieldCheck,
  Palette,
} from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { BrandFooter } from "@/components/branding/org-branding";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { getOrgBranding } from "@/lib/branding/branding-queries";

/**
 * Server-side buyer portal shell. Distinct from `PortalShell` (investors)
 * and `DevelopmentShell` (operators). Buyers never see internal jargon
 * (no "Development OS", no "Capital account", no "Wallet").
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
  const navItems = [
    { href: "/buyer-portal/dashboard", label: "Dashboard", Icon: Home },
    { href: "/buyer-portal/units", label: "My Villas", Icon: Building },
    { href: "/buyer-portal/reports", label: "Progress reports", Icon: FileText },
    { href: "/buyer-portal/payments", label: "Payments", Icon: CreditCard },
    { href: "/buyer-portal/selections", label: "Selections", Icon: Palette },
    { href: "/buyer-portal/contract", label: "Contract", Icon: FileSignature },
    { href: "/buyer-portal/documents", label: "Documents", Icon: Folder },
    { href: "/buyer-portal/kyc", label: "Verification", Icon: ShieldCheck },
  ];
  // White-label: org of the signed-in buyer's own row (never a param).
  const session = await getBuyerSession().catch(() => null);
  const brand = await getOrgBranding(session?.organizationId);
  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-line-soft bg-surface">
        <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
          <Link
            href="/buyer-portal/dashboard"
            className="font-display text-xl tracking-wide text-ink"
          >
            {brand.isCustom && brand.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- org-supplied public asset URL
              <img src={brand.logoUrl} alt={brand.displayName} className="h-8 w-auto max-w-[180px] object-contain" />
            ) : brand.isCustom ? (
              brand.displayName
            ) : (
              "ARCONIQUE"
            )}
          </Link>
          <div className="flex items-center gap-4 text-sm">
            <div className="text-right">
              <div className="font-medium text-ink">{buyerName}</div>
              <div className="text-xs text-ink-tertiary font-mono">
                {buyerCode}
              </div>
            </div>
            <SignOutButton variant="icon" />
          </div>
        </div>
      </header>
      <div className="flex-1 mx-auto max-w-7xl w-full px-6 py-6 grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6">
        <nav className="hidden md:block">
          <ul className="space-y-1">
            {navItems.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="flex items-center gap-2 px-3 py-2 rounded-sm text-sm text-ink-secondary hover:bg-muted hover:text-ink transition-colors"
                >
                  <item.Icon className="w-4 h-4" strokeWidth={1.75} />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <main className="space-y-6">{children}</main>
      </div>
      <BrandFooter brand={brand} />
    </div>
  );
}

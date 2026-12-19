import type { MetadataRoute } from "next";
import { OS_ROUTES } from "@/components/os-site/site-nav";

/**
 * os.arconique.com marketing sitemap. Lists only the public marketing
 * pages on the canonical marketing host (NEXT_PUBLIC_OS_HOST once the
 * os.arconique.com DNS exists; subscription.arconique.com until then).
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const host = process.env.NEXT_PUBLIC_OS_HOST || "subscription.arconique.com";
  const paths = [
    OS_ROUTES.home,
    OS_ROUTES.management,
    OS_ROUTES.ownerPortal,
    OS_ROUTES.guestApp,
    OS_ROUTES.fieldApp,
    OS_ROUTES.development,
    OS_ROUTES.investorPortal,
    OS_ROUTES.buyerPortal,
    OS_ROUTES.bundle,
    OS_ROUTES.ai,
    OS_ROUTES.pricing,
    OS_ROUTES.demo,
    OS_ROUTES.security,
    OS_ROUTES.customers,
    OS_ROUTES.contact,
    OS_ROUTES.privacy,
    OS_ROUTES.terms,
  ];
  const now = new Date();
  return paths.map((p) => ({
    url: `https://${host}${p === "/" ? "" : p}`,
    lastModified: now,
    changeFrequency: "monthly",
    priority: p === "/" ? 1 : p.startsWith("/legal") ? 0.2 : 0.7,
  }));
}

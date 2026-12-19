import type { MetadataRoute } from "next";

/** Crawl the marketing pages only; keep every app surface out of indexes. */
export default function robots(): MetadataRoute.Robots {
  const host = process.env.NEXT_PUBLIC_OS_HOST || "subscription.arconique.com";
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/dashboard",
        "/development-os",
        "/owner",
        "/investor-portal",
        "/buyer-portal",
        "/vendor",
        "/field",
        "/stay",
        "/platform",
        "/setup",
        "/accept-invitation",
        "/billing-locked",
        "/no-product-access",
      ],
    },
    sitemap: `https://${host}/sitemap.xml`,
  };
}

import { platformOrigin } from "@/lib/platform-hosts";
import type { Metadata } from "next";

/** Public host of the Arconique OS marketing site (os.arconique.com). */
export const OS_SITE_ORIGIN = platformOrigin("subscription");

type PageMeta = {
  title: string | { absolute: string };
  description?: string;
};

/**
 * Per-page metadata for os.arconique.com: self-referencing canonical plus
 * Open Graph / Twitter tags on the OS host. Without this the pages inherit
 * the app root's og:url (management.arconique.com) and carry no canonical.
 */
export function osPageMetadata(path: string, meta: PageMeta): Metadata {
  const ogTitle = typeof meta.title === "string" ? `${meta.title} · Arconique OS` : meta.title.absolute;
  return {
    ...meta,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: "Arconique OS",
      url: path,
      title: ogTitle,
      description: meta.description,
      locale: "en_US",
    },
    twitter: { card: "summary_large_image", title: ogTitle, description: meta.description },
  };
}

import type { Metadata, Viewport } from "next";
import { preload } from "react-dom";
import { headers } from "next/headers";
import { Analytics } from "@vercel/analytics/next";
import { CommandPaletteProvider } from "@/components/command-palette-provider";
import { SoftPress } from "@/components/motion/soft-press";
import { AskHost } from "@/components/ui/ask";
import { isPlatformKey, platformForHost, platformOrigin, type PlatformKey, requestHost } from "@/lib/platform-hosts";
import "@/styles/fonts.css";
import "./globals.css";

/**
 * Latin faces to preload: only what the first screen of that product draws.
 * The other faces are declared in src/styles/fonts.css and load on use.
 */
const INTER = "inter-normal-586e57b3d60ee73a";
const FRAUNCES = "fraunces-normal-ddcc54618477386d";
const INSTRUMENT = "instrument-serif-normal-e6099e249fd938cc";
const PRELOAD_FONTS: Record<string, string[]> = {
  management: [INTER, FRAUNCES],
  development: [INTER, INSTRUMENT],
  subscription: ["inter-tight-normal-103fc5fac08dcb15", FRAUNCES, INSTRUMENT],
};

/** Browser-tab titles: each address names only its own system. */
const SITE: Record<PlatformKey, { name: string; suffix: string; description: string }> = {
  management: {
    name: "Arconique Management OS",
    suffix: "Arconique Management OS",
    description:
      "An investor-grade operating system for premium Bali villa portfolios. Transparent owner statements, operations, and AI-assisted hospitality.",
  },
  development: {
    // Most page titles there already end with "Development OS".
    name: "Arconique Development OS",
    suffix: "Arconique",
    description: "Projects, budgets, procurement, sales and investor reporting for property developers.",
  },
  platform: {
    name: "Arconique Subscription",
    suffix: "Arconique Subscription",
    description: "Customer companies, plans and billing. Arconique team only.",
  },
  subscription: {
    name: "Arconique",
    suffix: "Arconique",
    description: "Software for property development and villa management.",
  },
};

/** Installable app of each system that has one. */
const MANIFEST: Partial<Record<PlatformKey, string>> = {
  management: "/manifest.json",
  development: "/manifest-development.json",
};

export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  const stamped = h.get("x-product");
  const platform =
    platformForHost(requestHost(h)) ?? (isPlatformKey(stamped) ? stamped : "management");
  const { name, suffix, description } = SITE[platform];
  const url = platformOrigin(platform);
  return {
    title: { default: name, template: `%s · ${suffix}` },
    description,
    metadataBase: new URL(url),
    openGraph: { title: name, description, url, siteName: name, locale: "en_US", type: "website" },
    icons: { icon: "/favicon.ico" },
    manifest: MANIFEST[platform],
    appleWebApp: { capable: true, statusBarStyle: "default", title: name },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F5EFE6" },
    { media: "(prefers-color-scheme: dark)", color: "#0C0E0D" },
  ],
};

/** Map the middleware-stamped `x-product` to the data-product attribute
 *  the new product-scoped palette uses. We only honour the three product
 *  surfaces — `platform` and tenant-scoped traffic fall through to no
 *  attribute (and inherit Management defaults). */
async function resolveDataProduct(): Promise<string | null> {
  try {
    const h = await headers();
    const product = h.get("x-product");
    if (
      product === "management" ||
      product === "development" ||
      product === "subscription"
    ) {
      return product;
    }
  } catch {
    // headers() unavailable (static generation, etc) — fall through.
  }
  return null;
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const dataProduct = await resolveDataProduct();
  for (const font of PRELOAD_FONTS[dataProduct ?? ""] ?? [INTER, FRAUNCES, INSTRUMENT]) {
    preload(`/fonts/${font}.woff2`, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }
  // Legacy `--font-display` / `--font-sans` / `--font-mono` are aliased
  // to the new typeface variables in globals.css :root so existing
  // primitives keep rendering with the swapped typefaces.
  return (
    <html
      lang="en"
      data-product={dataProduct ?? undefined}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-canvas text-ink antialiased">
        {/* MotionLayer (scroll-reveal / parallax / count-up / magnetic) is a
            MARKETING animation engine — it auto-tags every <section> with
            data-reveal (hiding it until scrolled into view) and runs a
            document-wide MutationObserver. Mounting it globally taxed every
            data-dense dashboard render and made dashboard sections start
            hidden. It now lives only in the public + product-landing layouts,
            where the reveal effects actually belong. */}
        <CommandPaletteProvider>{children}</CommandPaletteProvider>
        <AskHost />
        <SoftPress />
        <Analytics />
      </body>
    </html>
  );
}

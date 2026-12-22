import type { Metadata, Viewport } from "next";
import { preload } from "react-dom";
import { headers } from "next/headers";
import { Analytics } from "@vercel/analytics/next";
import { CommandPaletteProvider } from "@/components/command-palette-provider";
import "@/styles/fonts.css";
import "./globals.css";

/**
 * Sprint _handoff/ Task 1 — typeface system.
 *
 * The three product palettes ship with three matching display
 * typefaces (handoff INTEGRATION.md §1.1):
 *
 *  - Management OS  → Newsreader (warm humanist serif, with italic)
 *  - Development OS → Space Grotesk (technical sans for display)
 *  - Subscription   → Fraunces (variable-axis editorial serif)
 *
 * Body text on every product is Inter; monospace splits between
 * JetBrains Mono (Mgmt + Subscription) and IBM Plex Mono (Dev).
 *
 * The legacy CSS variable names `--font-display` / `--font-sans` /
 * `--font-mono` are preserved — the existing primitives reference them
 * and would otherwise lose their typography in one shot. `--font-display`
 * now points at Newsreader (was Instrument_Serif), `--font-sans` at
 * Inter (was Geist), `--font-mono` at JetBrains Mono (was Geist_Mono).
 *
 * The three product-specific axes (`--font-newsreader`, `--font-space`,
 * `--font-fraunces`, `--font-plex`, `--font-inter`) are also exposed so
 * port-from-prototype JSX from `_handoff/*.html` can address them
 * directly via inline styles.
 */
/**
 * Latin faces to preload. The faces and their --font-* variables are declared
 * in src/styles/fonts.css and served from public/fonts, so the build does not
 * depend on Google Fonts. Fraunces = Management family display serif,
 * Instrument Serif = Development family, Inter Tight = app body (theme-v2.css).
 */
const PRELOAD_FONTS = [
  "inter-normal-586e57b3d60ee73a",
  "ibm-plex-mono-normal-cdec7fa3927eb560",
  "ibm-plex-mono-normal-af5dd2b5d3f396f3",
  "inter-tight-normal-103fc5fac08dcb15",
  "space-grotesk-normal-36966cca54120369",
  "jetbrains-mono-normal-bb3ef058b751a6ad",
  "instrument-serif-normal-e6099e249fd938cc",
  "instrument-serif-italic-9cc5b37ab1350db7",
  "fraunces-normal-ddcc54618477386d",
  "fraunces-italic-e7c3e87a1342aad3",
  "newsreader-normal-5611c55482296524",
  "newsreader-italic-4b9bb515ce6d026f",
];

export const metadata: Metadata = {
  title: {
    default: "Arconique Management OS",
    template: "%s · Arconique Management OS",
  },
  description:
    "An investor-grade operating system for premium Bali villa portfolios. Transparent owner statements, operations, and AI-assisted hospitality.",
  metadataBase: new URL("https://management.arconique.com"),
  openGraph: {
    title: "Arconique Management OS",
    description:
      "Investor-grade villa management for premium Bali portfolios — transparent statements, calm operations, permission-aware AI.",
    url: "https://management.arconique.com",
    siteName: "Arconique Management OS",
    locale: "en_US",
    type: "website",
  },
  icons: {
    icon: "/favicon.ico",
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Arconique",
  },
};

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
  for (const font of PRELOAD_FONTS) {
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
        <Analytics />
      </body>
    </html>
  );
}

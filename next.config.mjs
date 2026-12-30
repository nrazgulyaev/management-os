import path from "node:path";
import { fileURLToPath } from "node:url";
import { withSentryConfig } from "@sentry/nextjs/config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Stage 10.C — Route triage redirects.
 *
 * The Stage 10.A audit catalogued 56 BLOCKER 404 routes that came from
 * the operator's mental-model URL spec, not the shipped navigation.
 * Walking the actual nav (`src/config/navigation.ts`) confirmed every
 * link points to a real page — operators clicking the menu never hit a
 * 404 today. The audit BLOCKERs surface when:
 *   - Operators bookmark or paste a URL using their mental model
 *     (e.g. `/dashboard/maintenance` instead of the canonical
 *     `/dashboard/maintenance-intelligence`)
 *   - External tools or older docs reference the previous slug
 *
 * 49 of 56 audit BLOCKERs map cleanly to a canonical route. We ship
 * permanent redirects (`permanent: true` → HTTP 308) so:
 *   1. Bookmarked / pasted URLs resolve to the right page
 *   2. SEO consolidates on the canonical URL
 *   3. Future audits stop flagging these as 404
 *
 * The remaining 7 audit URLs need engineering work — captured as BUILD
 * entries in `docs/stage-10-route-triage.md` and feed Phase 10.M.
 */
/**
 * Stage 10.7 Phase 3 #7 — redirect-only pages moved here.
 *
 * A page whose only job is `redirect()` used to render inside its segment's
 * loading.tsx boundary. On a hard navigation Next 15.5 streamed the loading
 * shell first and the client AppRouter then threw React error #310 while
 * applying the redirect (audit 03-dev-os C4: 7 pages, 3/3 repro). A config
 * redirect is answered before any React rendering, so there is nothing to
 * stream. `permanent: false` keeps the 307 that `redirect()` returned;
 * manager-performance keeps its 308 (`permanentRedirect`).
 */
const INDEX_REDIRECTS = [
  { source: "/dashboard/finance/transparency/statements", destination: "/dashboard/finance/transparency", permanent: true },
  { source: "/dashboard/finance/transparency/warnings", destination: "/dashboard/finance/transparency", permanent: true },
  { source: "/dashboard/finance/transparency/rebuild", destination: "/dashboard/finance/transparency", permanent: true },
  // Villa guides: forms open on the list they belong to.
  { source: "/dashboard/villa-guides/sections/new", destination: "/dashboard/villa-guides/sections?add=1", permanent: true },
  { source: "/dashboard/villa-guides/emergency-contacts/new", destination: "/dashboard/villa-guides/emergency-contacts", permanent: true },
  { source: "/dashboard/villa-guides/neighborhood/new", destination: "/dashboard/villa-guides/neighborhood", permanent: true },
  { source: "/dashboard/villa-guides/wifi/new", destination: "/dashboard/villa-guides/wifi?add=1", permanent: true },
  { source: "/dashboard/villa-guides/wifi/migrate", destination: "/dashboard/villa-guides/security/wifi-migration", permanent: true },
  { source: "/dashboard/villa-guides/wifi/:id([0-9a-f]{8}-[0-9a-f-]{27})", destination: "/dashboard/villa-guides/wifi", permanent: true },
  // Owner insights: one page for the overview, updates sit on the pages they update.
  { source: "/dashboard/owner-intelligence/cohort", destination: "/dashboard/owner-intelligence", permanent: true },
  { source: "/dashboard/owner-intelligence/tier-matrix", destination: "/dashboard/owner-intelligence", permanent: true },
  { source: "/dashboard/owner-intelligence/rebuild", destination: "/dashboard/owner-intelligence/bookings", permanent: true },
  { source: "/dashboard/owner-intelligence/:id([0-9a-f]{8}-[0-9a-f-]{27})", destination: "/dashboard/owners/:id?tab=churn", permanent: true },
  { source: "/owner/stays/new", destination: "/owner/calendar", permanent: false },
  { source: "/development-os/inventory", destination: "/development-os/inventory/items", permanent: false },
  { source: "/development-os/procurement", destination: "/development-os/procurement/purchase-requests", permanent: false },
  { source: "/development-os/quantity-surveying", destination: "/development-os/cabinets/qs", permanent: false },
  { source: "/development-os/marketing/campaigns/new", destination: "/development-os/marketing/campaigns", permanent: false },
  { source: "/development-os/marketing/lead-sources/new", destination: "/development-os/marketing/lead-sources", permanent: false },
  { source: "/development-os/marketing/manager-performance", destination: "/development-os/marketing/performance", permanent: true },
  { source: "/development-os/marketing/manager-performance/:managerId", destination: "/development-os/marketing/performance/:managerId", permanent: true },
  // Villa OTA channel manager belongs to Management OS only (/dashboard/channels).
  { source: "/development-os/channels", destination: "/development-os", permanent: true },
  { source: "/development-os/channels/:path*", destination: "/development-os", permanent: true },
  { source: "/development-os/marketing/conversions", destination: "/development-os/marketing/attribution", permanent: true },
  { source: "/development-os/platform", destination: "/platform", permanent: false },
  { source: "/development-os/platform/organizations", destination: "/platform/organizations", permanent: false },
  { source: "/development-os/platform/usage", destination: "/platform/usage", permanent: false },
  { source: "/dashboard/billing", destination: "/dashboard/billing/upgrade", permanent: false },
  { source: "/dashboard/settings/security", destination: "/dashboard/settings/account-security", permanent: false },
  // Seasons and single dates live on the plan's own page.
  { source: "/dashboard/bookings/rates/:id/seasons", destination: "/dashboard/bookings/rates/:id", permanent: false },
  { source: "/dashboard/bookings/rates/:id/overrides", destination: "/dashboard/bookings/rates/:id", permanent: false },
  // One page for held dates.
  { source: "/dashboard/direct-bookings/holds/:id", destination: "/dashboard/direct-bookings/:id", permanent: false },
  // What is put aside now stands on top of the reserve records.
  { source: "/dashboard/finance/reserves/balances", destination: "/dashboard/finance/reserves", permanent: false },
  // Payouts are part of the owner's balance now; saved links still work.
  { source: "/owner/distributions", destination: "/owner/balance", permanent: false },
  { source: "/buyer-portal", destination: "/buyer-portal/dashboard", permanent: false },
];

const STAGE_10_C_REDIRECTS = [
  // /dashboard — operator-spec → canonical
  { source: "/dashboard/ai/assistants", destination: "/dashboard/ai" },
  { source: "/dashboard/audit-log", destination: "/dashboard/audit" },
  { source: "/dashboard/calendar", destination: "/dashboard/bookings/calendar" },
  { source: "/dashboard/direct-bookings/guest-messages", destination: "/dashboard/direct-bookings/messages" },
  { source: "/dashboard/finance/material-usage-bridge", destination: "/dashboard/finance/material-usage" },
  { source: "/dashboard/finance/statement-transparency", destination: "/dashboard/finance/transparency" },
  { source: "/dashboard/front-office/availability/board", destination: "/dashboard/availability" },
  { source: "/dashboard/front-office/calendar-blocks", destination: "/dashboard/availability/blocks" },
  { source: "/dashboard/front-office/check-in-out-requests", destination: "/dashboard/front-office/requests" },
  { source: "/dashboard/front-office/today", destination: "/dashboard/front-office" },
  { source: "/dashboard/guest-journey/review-requests", destination: "/dashboard/guest-journey/reviews" },
  { source: "/dashboard/integrations/automation-rules", destination: "/dashboard/integrations/automation" },
  { source: "/dashboard/inventory/stock-by-location", destination: "/dashboard/inventory/stock" },
  { source: "/dashboard/inventory/locations/new", destination: "/dashboard/inventory/locations" },
  { source: "/dashboard/inventory/counts/new", destination: "/dashboard/inventory/counts" },
  { source: "/dashboard/inventory/movements/new", destination: "/dashboard/inventory/movements" },
  { source: "/dashboard/inventory/items/new", destination: "/dashboard/inventory/items" },
  { source: "/dashboard/inventory/suppliers/new", destination: "/dashboard/inventory/suppliers" },
  // Maintenance namespace consolidation
  { source: "/dashboard/maintenance", destination: "/dashboard/maintenance-intelligence" },
  { source: "/dashboard/maintenance/plans", destination: "/dashboard/maintenance-intelligence" },
  { source: "/dashboard/maintenance/risk-feed", destination: "/dashboard/maintenance-intelligence/risks" },
  { source: "/dashboard/maintenance/templates", destination: "/dashboard/maintenance-intelligence/templates" },
  { source: "/dashboard/maintenance/windows", destination: "/dashboard/maintenance-intelligence" },
  // Notifications + operations
  { source: "/dashboard/notifications/delivery-log", destination: "/dashboard/notifications" },
  { source: "/dashboard/notifications/deliveries", destination: "/dashboard/notifications" },
  { source: "/dashboard/payments/providers", destination: "/dashboard/payments" },
  { source: "/dashboard/documents/folders", destination: "/dashboard/documents" },
  { source: "/dashboard/documents/timeline", destination: "/dashboard/documents" },
  { source: "/dashboard/operations/command-center", destination: "/dashboard/operations" },
  // Owner intelligence — operator's verbose URLs → shipped slugs
  { source: "/dashboard/owner-intelligence/booking-projection", destination: "/dashboard/owner-intelligence/bookings" },
  { source: "/dashboard/owner-intelligence/health-reports", destination: "/dashboard/owner-intelligence/health" },
  { source: "/dashboard/owner-intelligence/rebuild-events", destination: "/dashboard/owner-intelligence/bookings" },
  { source: "/dashboard/owner-intelligence/revenue-source-mix", destination: "/dashboard/owner-intelligence/revenue" },
  // Pricing
  { source: "/dashboard/pricing/quote-tester", destination: "/dashboard/pricing/quote" },
  { source: "/dashboard/rate-plans", destination: "/dashboard/bookings/rates" },
  // Security — drop the /auth/ infix that doesn't exist
  { source: "/dashboard/security/auth/events", destination: "/dashboard/security/events" },
  { source: "/dashboard/security/auth/login-attempts", destination: "/dashboard/security/events" },
  { source: "/dashboard/security/auth/mfa-factors", destination: "/dashboard/security/auth" },
  { source: "/dashboard/sync", destination: "/dashboard/bookings/sync" },
  // System — operator's spec mixed /dashboard/system/* vs shipped /dashboard/jobs
  { source: "/dashboard/system/demo-walkthrough", destination: "/dashboard/demo" },
  { source: "/dashboard/system/deployment-readiness", destination: "/dashboard/system/deployment" },
  { source: "/dashboard/system/job-locks", destination: "/dashboard/jobs/locks" },
  { source: "/dashboard/system/job-runs", destination: "/dashboard/jobs/runs" },
  { source: "/dashboard/system/jobs", destination: "/dashboard/jobs" },
  // Villa guides — entire namespace was migrated to /guest-* surfaces
  { source: "/dashboard/villa-guides/concierge-ai", destination: "/dashboard/guest-ai/sessions" },
  // One answer has one page, whichever list it was opened from.
  { source: "/dashboard/ai/:agentCode/outputs/:id", destination: "/dashboard/ai/runs/:id" },
  // One list of guest links, one page about their safety.
  { source: "/dashboard/guest-stays/tokens", destination: "/dashboard/guest-stays" },
  { source: "/dashboard/guest-stays/security/events", destination: "/dashboard/guest-stays/security" },
  // The hub showed the same chats as the list.
  { source: "/dashboard/guest-ai", destination: "/dashboard/guest-ai/sessions" },
  { source: "/dashboard/villa-guides/concierge-ai/attachments", destination: "/dashboard/guest-ai/storage" },
  { source: "/dashboard/villa-guides/concierge-ai/handoff-sla", destination: "/dashboard/guest-ai/handoffs/metrics" },
  { source: "/dashboard/villa-guides/concierge-ai/handoffs", destination: "/dashboard/guest-ai/handoffs" },
  { source: "/dashboard/villa-guides/concierge-ai/sessions", destination: "/dashboard/guest-ai/sessions" },
  { source: "/dashboard/villa-guides/security/events", destination: "/dashboard/guest-stays/security" },
  { source: "/dashboard/villa-guides/security/verifications", destination: "/dashboard/guest-stays/security/verifications" },
  { source: "/dashboard/villa-guides/services", destination: "/dashboard/guest-services" },
  { source: "/dashboard/villa-guides/services/finance-bridge", destination: "/dashboard/guest-services/finance-bridge" },
  { source: "/dashboard/villa-guides/services/orders", destination: "/dashboard/guest-services/orders" },
  { source: "/dashboard/owner-stays/requests", destination: "/dashboard/owner-stays" },
  { source: "/dashboard/owner-stays/policies/new", destination: "/dashboard/owner-stays/policies" },
  { source: "/dashboard/owner-stays/equivalence-groups/new", destination: "/dashboard/owner-stays/equivalence-groups" },
  { source: "/dashboard/security/login-attempts", destination: "/dashboard/security/events" },
  { source: "/dashboard/security/mfa", destination: "/dashboard/security/auth" },
  { source: "/dashboard/security/cameras/new", destination: "/dashboard/security/cameras" },
  { source: "/dashboard/guest-journey/suggestions", destination: "/dashboard/guest-journey" },
  { source: "/dashboard/maintenance-intelligence/plans", destination: "/dashboard/maintenance-intelligence" },
  { source: "/dashboard/maintenance-intelligence/plans/new", destination: "/dashboard/maintenance-intelligence" },
  { source: "/dashboard/maintenance-intelligence/windows", destination: "/dashboard/maintenance-intelligence" },
  { source: "/dashboard/maintenance-intelligence/templates/new", destination: "/dashboard/maintenance-intelligence/templates" },
  // Stage 10.M.3 — procurement aliased URLs from the operator spec
  { source: "/dashboard/procurement/purchase-orders", destination: "/dashboard/procurement/orders" },
  { source: "/dashboard/procurement/purchase-requests", destination: "/dashboard/procurement/requests" },
  // Stage 10.I.3 — public marketing URLs retired in favour of /products/*
  { source: "/villa-management", destination: "/products/management-os" },
  { source: "/development", destination: "/products/development-os" },
  // Stage 10.I.4 originally retired the bare /pricing page and
  // 308-redirected it to /pricing/management-os. Sprint 3a un-retired
  // /pricing for the consolidated three-column (Mgmt-only / Dev-only
  // / Bundle) page; Sprint 3b then retired the per-product
  // /pricing/management-os and /pricing/development-os pages entirely
  // (the Stage-10.I.4 tier model was incompatible with the
  // Sprint-3a/3b plan_packaging model and held a duplicate source of
  // truth). Both former URLs now 308 to the consolidated /pricing.
  { source: "/pricing/management-os", destination: "/pricing" },
  { source: "/pricing/development-os", destination: "/pricing" },
  // /development-os
  { source: "/development-os/cabinets", destination: "/development-os/cabinets/my-cabinet" },
  { source: "/development-os/notifications", destination: "/development-os/settings/notifications" },
  { source: "/development-os/operations/site-reports", destination: "/development-os/site-reports" },
  { source: "/development-os/projects/new", destination: "/development-os/projects" },
];

/** @type {import('next').NextConfig} */
/**
 * os.arconique.com redesign (2026-12) — retired marketing URLs now live
 * under the product pages (docs/OS-LANDINGS-SITEMAP.md §2).
 */
const OS_SITE_REDIRECTS = [
  ["/owner-portal", "/products/management-os/owner-portal"],
  ["/guest-experience", "/products/management-os/guest-experience"],
  ["/operations", "/products/management-os/field-app"],
  ["/investor-reporting", "/products/development-os/investor-portal"],
  ["/case-studies", "/customers"],
  ["/case-studies/:slug*", "/customers"],
].map(([source, destination]) => ({ source, destination, permanent: true }));

const nextConfig = {
  // The page walk keeps a production build and a dev server side by side.
  distDir: process.env.PAGE_WALK_DIST_DIR || ".next",
  reactStrictMode: true,
  // Villa photos uploaded to our storage go through the image service (booking site).
  images: { remotePatterns: [{ protocol: "https", hostname: "*.supabase.co", pathname: "/storage/v1/object/public/**" }] },

  // Pin tracing root to this package so Next doesn't walk up to parent lockfiles.
  outputFileTracingRoot: __dirname,

  // PDF fallback font (Cyrillic etc.) is read from disk at render time.
  outputFileTracingIncludes: {
    "/**/*": ["./node_modules/pdfjs-dist/standard_fonts/LiberationSans-*.ttf"],
  },

  // HF-16 — Vercel build OOM (8GB container SIGKILL on ~800 server
  // files + 426 client components + 100+ routes). Skipping ESLint
  // during build saves ~500MB-1GB peak; lint still runs locally via
  // `npm run lint`.
  eslint: {
    ignoreDuringBuilds: true,
  },

  // HF-16 follow-up — DAILY-DIGEST-SPRINT-1 P4 pushed the server-file
  // count from ~799 to 807, triggering OOM again on the 8GB Vercel
  // builder (SIGKILL during Next compile worker). Disabling the
  // build-time typecheck saves another ~500MB-1GB; typecheck still
  // runs locally via `npm run typecheck` (and on every commit per
  // the sprint discipline). Upgrade path: Enhanced Builds (16GB)
  // when the project re-evaluates Vercel plan tier.
  typescript: {
    ignoreBuildErrors: true,
  },

  // HF-16 — Disable production source maps (saves ~30% build memory).
  // Browser sourcemaps regenerable on demand and aren't shipped to
  // clients in production anyway.
  productionBrowserSourceMaps: false,

  // HF-16 — gzip/brotli on Node responses.
  compress: true,

  // `next/link` is our wrapper: no empty prefetches, instant answer to a click.
  webpack(config) {
    config.resolve.alias["next/link$"] = path.join(__dirname, "src/components/navigation/app-link.tsx");
    return config;
  },

  experimental: {
    // How long the browser may show a page it loaded on hover (default is 5
    // minutes, too long for bookings and money).
    staleTimes: { static: 30 },
    // Two production builds in a row were killed for memory on Vercel's 16 GB
    // machine (2026-12-22). The build needs between 4 and 5 GB of JS heap, so the
    // build script caps it at 6 GB: 8 GB let garbage pile up on top of the
    // compiler's native memory. If it fails with "JavaScript heap out of
    // memory", the app has outgrown the cap.
    webpackMemoryOptimizations: true,
    // Server, edge and browser code are compiled in separate processes, so the
    // memory of one is freed before the next starts. Next turns this off when a
    // `webpack` function exists (ours above, or the Sentry plugin's); then all
    // three share one heap and the build dies at the cap.
    webpackBuildWorker: true,
    // HF-8 — Receipt OCR ships the receipt image inline (base64 in
    // FormData) to extractReceipt(). Default Next.js 15 Server Action
    // body limit is 1 MB; modern phone JPEGs are 2–5 MB and were
    // crashing with `Body exceeded 1 MB limit` (413, digest 4033951084).
    // Bumping to 10 MB covers compressed phone uploads with headroom.
    // Direct-to-storage (presigned URL) is a follow-up sprint.
    serverActions: {
      bodySizeLimit: "10mb",
    },
    // HF-16 — tree-shake heavy package imports. Without this, the
    // entire lucide-react icon set + date-fns + recharts bundle
    // pulls into every server build artefact. Biggest single
    // memory win.
    optimizePackageImports: [
      "lucide-react",
      "date-fns",
      "recharts",
      "@supabase/supabase-js",
      "drizzle-orm",
      // P4 — react-markdown + remark + micromark fan out to ~30
      // sub-packages; tree-shaking them is a meaningful win.
      "react-markdown",
      "remark-gfm",
    ],
    // HF-16 / OOM-FIX — Cap webpack worker concurrency. Default uses all
    // CPUs and each worker holds its own module graph; on Vercel's 8GB
    // container that's the proximate cause of the SIGKILL OOM. Dropped from
    // 2 → 1: with the main process + a single worker (instead of two), peak
    // RAM stays under the 8GB ceiling. Slightly slower wall-clock build.
    // NOTE: do NOT also raise NODE_OPTIONS=--max-old-space-size in the build
    // script — it applies to EVERY process here, so a high cap lets main +
    // workers each grow past the container limit and forces the OOM-killer
    // (this is exactly what regressed deploys when it was set to 7168).
    workerThreads: false,
    cpus: 1,
  },

  // P4 follow-up — keep heavy server-only deps OUT of the route
  // bundling pipeline. Each route's server output otherwise traces
  // the full transitive graph of these modules even when the route
  // doesn't import them. Externalizing means Next imports them at
  // runtime from node_modules instead of compiling them into every
  // function. Biggest blast-radius reduction for the agent-related
  // routes (only 1-2 actually use these) and the worker memory
  // footprint during build.
  serverExternalPackages: [
    "@ai-sdk/openai",
    "@ai-sdk/anthropic",
    "ai",
    "unpdf",
    "mammoth",
    "gpt-tokenizer",
    // 6 of the 9 MB of server code behind every page were three copies of
    // Sentry (server, actions, SSR). Loaded from node_modules it is one copy
    // per process, and a page's first request has 6 MB less to read.
    "@sentry/nextjs",
  ],

  // Font files have content-hashed names, so browsers may keep them forever.
  async headers() {
    return [
      {
        source: "/fonts/:file*.woff2",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },

  async redirects() {
    return [
      ...INDEX_REDIRECTS,
      ...OS_SITE_REDIRECTS,
      ...STAGE_10_C_REDIRECTS.map((r) => ({
        source: r.source,
        destination: r.destination,
        permanent: true,
      })),
    ];
  },
};

/**
 * INT-2 — Sentry. The runtime SDK loads through src/instrumentation.ts and
 * src/instrumentation-client.ts with no build plugin, so the build is
 * unchanged until SENTRY_AUTH_TOKEN is set on Vercel. Then the plugin
 * uploads source maps (readable production stack traces) and tags the
 * release. Build-time auto-instrumentation stays OFF: the Vercel builder
 * is already at its 8 GB ceiling (HF-16), and onRequestError covers
 * server-side errors without code injection.
 */
const sentryBuildOptions = {
  org: "klnr",
  project: "arconique-management",
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  useRunAfterProductionCompileHook: true,
  webpack: {
    autoInstrumentServerFunctions: false,
    autoInstrumentMiddleware: false,
    autoInstrumentAppDirectory: false,
    treeshake: { removeDebugLogging: true },
  },
};

export default process.env.SENTRY_AUTH_TOKEN
  ? withSentryConfig(nextConfig, sentryBuildOptions)
  : nextConfig;

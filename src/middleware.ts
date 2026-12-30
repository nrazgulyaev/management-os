/**
 * Routing by address. Three separate systems and one public website; the
 * list of addresses is in src/lib/platform-hosts.ts.
 *
 * On a platform address the middleware:
 *   - sends `/` to that platform's own home (the login wall catches visitors),
 *   - shows only the pages that belong to it (PRODUCT_SUBDOMAINS below),
 *   - never forwards between Management OS and Development OS: each one treats
 *     the other's pages as unknown,
 *   - forwards public pages to the website and /platform to the Subscription
 *     console,
 *   - lets /api/* through (data, not pages).
 *
 * app.arconique.com is the old shared address: its pages forward to the
 * platform that owns them (legacyAppTarget).
 *
 * `<tenant>.arconique.com` stamps `x-tenant-slug`; reserved names pass through.
 *
 * Roles are checked by the route-group layouts, not here. Localhost and
 * preview addresses render any page as is.
 */

import { type NextRequest, NextResponse } from "next/server";
import {
  hasSupabaseSessionCookie,
  isProtectedAppPath,
  isWarmUpRequest,
  loginRedirectPath,
} from "@/features/auth/session-gate-pure";
import { uiProductForPath } from "@/features/auth/ui-product-pure";
import {
  DEMO_READ_ONLY_MESSAGE,
  extractAccessToken,
  isDemoReadOnlyClaims,
  isSafeMethod,
  isWriteAllowedPath,
} from "@/features/auth/demo-read-only-pure";
import { verifySupabaseJwt } from "@/features/auth/jwt-verify";
import {
  IMPERSONATION_COOKIE,
  READ_ONLY_MESSAGE,
  isImpersonationWriteBlocked,
  verifyImpersonationToken,
} from "@/features/impersonation/token-pure";
import {
  LEGACY_APP_HOST,
  PLATFORM_HOME,
  PLATFORM_HOSTS,
  RECOVERY_PLATFORM_COOKIE,
  ROOT_DOMAIN,
  isPlatformKey,
  isSessionCookie,
  platformForHost,
  sessionCookieName,
  sharedSessionCookieName,
  type PlatformKey,
  requestHost,
} from "@/lib/platform-hosts";

// ============================================================================
// What each platform serves
// ============================================================================

export interface ProductSubdomainConfig {
  allowedPrefixes: readonly string[];
  defaultLanding: string;
}

/** Sign-in pages every platform serves on its own address. */
const ENTRY_PREFIXES = [
  "/login",
  "/forgot-password",
  "/reset-password",
  "/auth",
  "/setup",
  "/no-product-access",
] as const;

export const PRODUCT_SUBDOMAINS = {
  management: {
    allowedPrefixes: [
      "/dashboard",
      "/owner",
      "/field",
      "/stay",
      ...ENTRY_PREFIXES,
      "/accept-invitation",
      "/billing-locked",
      // Lead nurture email unsubscribe (migration 0209): public, token-gated.
      "/unsubscribe",
      // Company booking sites and guest booking pages; also on the website.
      "/book",
    ],
    defaultLanding: "/",
  },
  development: {
    allowedPrefixes: [
      "/development-os",
      // Public, token-gated links: buyer offers, e-signing, data rooms, unsubscribe.
      "/offer",
      "/esign",
      "/data-room",
      "/unsubscribe",
      "/investor-portal",
      "/buyer-portal",
      "/vendor",
      ...ENTRY_PREFIXES,
      "/accept-invitation",
      "/billing-locked",
    ],
    defaultLanding: "/",
  },
  // The public website (os.arconique.com).
  subscription: {
    allowedPrefixes: [
      "/pricing",
      "/signup",
      "/sign-up",
      "/products",
      "/portfolio",
      "/case-studies",
      "/contact",
      "/guest-experience",
      "/operations",
      "/investor-reporting",
      "/owner-portal",
      "/book",
      "/features",
      "/bundle",
      "/ai",
      "/demo",
      "/security",
      "/customers",
      "/legal",
      // "Which system do you use?" page; no sign-in form here.
      "/login",
      // Claude connector authorisation, served wherever /api/mcp is.
      "/auth",
    ],
    defaultLanding: "/",
  },
  // The Subscription console (subscription.arconique.com).
  platform: {
    allowedPrefixes: ["/platform", ...ENTRY_PREFIXES],
    defaultLanding: "/",
  },
} as const satisfies Record<PlatformKey, ProductSubdomainConfig>;

export type ProductSubdomain = keyof typeof PRODUCT_SUBDOMAINS;

// ============================================================================
// Reserved subdomains (per-tenant pass-through)
// ============================================================================

const RESERVED_SUBDOMAINS = new Set([
  "app",
  "www",
  "api",
  "marketing",
  "status",
  "docs",
  "public",
  "investors",
  // Platform addresses (src/lib/platform-hosts.ts).
  "os",
  "subscription",
]);

const APEX_DOMAINS = new Set([
  "arconique.com",
  "localhost",
  "127.0.0.1",
  "vercel.app",
]);

/** Hosts that get the cross-product redirect skip — we want `localhost:3000`
 *  and preview deploys to render whatever path the dev typed without bouncing
 *  to a real subdomain (which probably isn't even reachable from their
 *  laptop). Product subdomain detection on these hosts still works for the
 *  `<product>.localhost` dev pattern. */
export function isLocalOrPreviewHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().split(":")[0];
  if (lower === "localhost" || lower === "127.0.0.1") return true;
  if (lower.endsWith(".localhost")) return true;
  if (lower.endsWith(".vercel.app")) return true;
  return false;
}

// ============================================================================
// Pure helpers — exported for tests
// ============================================================================

export function detectProductSubdomain(
  host: string,
): ProductSubdomain | null {
  if (APEX_DOMAINS.has(host.toLowerCase().split(":")[0])) return null;
  return platformForHost(host);
}

/** Production address of a platform. */
export function canonicalHostFor(product: ProductSubdomain): string {
  return PLATFORM_HOSTS[product];
}

export function isPathAllowedOnProduct(
  product: ProductSubdomain,
  pathname: string,
): boolean {
  if (pathname === "/") return true;
  const cfg = PRODUCT_SUBDOMAINS[product];
  for (const prefix of cfg.allowedPrefixes) {
    if (pathname === prefix) return true;
    if (pathname.startsWith(prefix + "/")) return true;
  }
  return false;
}

/** Every prefix that belongs to exactly one platform. Computed once. */
function buildUniquePrefixMap(): Map<string, ProductSubdomain> {
  const counts = new Map<string, ProductSubdomain[]>();
  for (const product of Object.keys(PRODUCT_SUBDOMAINS) as ProductSubdomain[]) {
    for (const prefix of PRODUCT_SUBDOMAINS[product].allowedPrefixes) {
      const list = counts.get(prefix) ?? [];
      list.push(product);
      counts.set(prefix, list);
    }
  }
  const unique = new Map<string, ProductSubdomain>();
  for (const [prefix, products] of counts) {
    if (products.length === 1) unique.set(prefix, products[0]);
  }
  return unique;
}

const UNIQUE_PREFIX_TO_PRODUCT = buildUniquePrefixMap();

/** Find the product that uniquely owns this pathname's prefix, or null
 *  if the path is shared (`/login`, `/legal`, etc.) or not recognised. */
export function detectPathProduct(
  pathname: string,
): ProductSubdomain | null {
  for (const [prefix, product] of UNIQUE_PREFIX_TO_PRODUCT) {
    if (pathname === prefix) return product;
    if (pathname.startsWith(prefix + "/")) return product;
  }
  return null;
}

export function extractTenantSlug(hostname: string): string | null {
  const lower = hostname.toLowerCase().split(":")[0];
  if (APEX_DOMAINS.has(lower)) return null;
  if (lower.endsWith(".vercel.app")) return null;

  if (lower.endsWith(".localhost")) {
    const slug = lower.replace(/\.localhost$/, "");
    if (RESERVED_SUBDOMAINS.has(slug)) return null;
    if (slug in PRODUCT_SUBDOMAINS) return null;
    return slug || null;
  }

  if (lower.endsWith(".arconique.com")) {
    const slug = lower.replace(/\.arconique\.com$/, "");
    if (RESERVED_SUBDOMAINS.has(slug)) return null;
    if (slug in PRODUCT_SUBDOMAINS) return null;
    return slug || null;
  }

  return null;
}

/**
 * Where a page asked for on the wrong address should open instead, or null to
 * stay. Management OS and Development OS never point at each other.
 */
export function crossPlatformTarget(
  product: ProductSubdomain,
  pathname: string,
): ProductSubdomain | null {
  const owner = detectPathProduct(pathname);
  if (!owner || owner === product) return null;
  const isProductPair =
    (product === "management" || product === "development") &&
    (owner === "management" || owner === "development");
  return isProductPair ? null : owner;
}

/** Claude connector sign-in started on the old address has to finish there. */
function isConnectorPath(pathname: string, next: string | null): boolean {
  return (
    pathname === CONNECTOR_PATH ||
    pathname === "/login/mfa" ||
    (pathname === "/login" && (next ?? "").startsWith(`${CONNECTOR_PATH}?`))
  );
}
const CONNECTOR_PATH = "/auth/claude-connect";

/**
 * Old shared address (app.arconique.com): which platform a page now lives on,
 * or null when it stays there.
 */
export function legacyAppTarget(
  pathname: string,
  searchParams: URLSearchParams,
  recoveryPlatform?: string,
): ProductSubdomain | null {
  const next = searchParams.get("next");
  if (isConnectorPath(pathname, next)) return null;
  if (pathname === "/") return "subscription";
  if (pathname === "/auth/confirm" && isPlatformKey(recoveryPlatform)) return recoveryPlatform;
  // Unsubscribe links are sent by Development OS sales.
  if (pathname.startsWith("/unsubscribe/")) return "development";
  if (pathname.startsWith("/book/")) return "subscription";
  const own = detectPathProduct(pathname);
  if (own) return own;
  // /login?next=/development-os → the platform the person was heading for.
  if (next?.startsWith("/")) return detectPathProduct(next.split("?")[0]) ?? "management";
  return "management";
}

// ============================================================================
// Middleware entrypoint
// ============================================================================

function withProductHeaders(
  response: NextResponse,
  product: ProductSubdomain,
  hostname: string,
): NextResponse {
  response.headers.set("x-product", product);
  response.headers.set("x-tenant-host", hostname);
  return response;
}

function redirectToPlatform(request: NextRequest, platform: ProductSubdomain): NextResponse {
  const url = new URL(request.nextUrl.toString());
  url.protocol = "https:";
  url.host = canonicalHostFor(platform);
  url.port = "";
  return NextResponse.redirect(url, { status: 307 });
}

/**
 * Sessions used to live in one cookie shared by every *.arconique.com address.
 * Each address now has its own, so the shared one is removed when seen.
 */
function dropSharedSession(request: NextRequest, response: NextResponse): NextResponse {
  if (request.nextUrl.pathname.startsWith("/api/")) return response;
  const shared = sharedSessionCookieName(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (!shared || !sessionCookieName(requestHost(request.headers))) return response;
  for (const { name } of request.cookies.getAll()) {
    if (isSessionCookie(name, shared) || name === `${shared}-code-verifier`) {
      response.cookies.set(name, "", { domain: `.${ROOT_DOMAIN}`, path: "/", maxAge: 0, secure: true });
    }
  }
  return response;
}

function routeMiddleware(request: NextRequest): NextResponse {
  return dropSharedSession(request, routeRequest(request));
}

function routeRequest(request: NextRequest): NextResponse {
  const hostname = requestHost(request.headers) ?? "";
  const pathname = request.nextUrl.pathname;

  // `/.well-known/*` (OAuth discovery for the MCP connector) is machine
  // traffic like /api — it must answer on every product host unchanged.
  const isApiRoute =
    pathname === "/api" || pathname.startsWith("/api/") || pathname.startsWith("/.well-known/");

  const isPageLoad = request.method === "GET" || request.method === "HEAD";
  const isLiveHost = !isLocalOrPreviewHost(hostname);

  // ---- Old shared address: pages open on the platform they belong to ----
  if (!isApiRoute && isPageLoad && hostname.toLowerCase().split(":")[0] === LEGACY_APP_HOST) {
    const target = legacyAppTarget(
      pathname,
      request.nextUrl.searchParams,
      request.cookies.get(RECOVERY_PLATFORM_COOKIE)?.value,
    );
    if (target) return redirectToPlatform(request, target);
  }

  // ---- Page of another system: forward before asking for a login ----
  const product = detectProductSubdomain(hostname);
  if (product && !isApiRoute && isLiveHost) {
    const target = crossPlatformTarget(product, pathname);
    if (target) return redirectToPlatform(request, target);
  }
  const isOwnPage = !product || !isLiveHost || isPathAllowedOnProduct(product, pathname);

  // ---- Layer 0: auth wall (SEC-1, Stage 10.7 audit) ----
  // Without a session cookie for THIS address, send the visitor to its /login
  // and remember where they were going. Cookie presence is only the fast first
  // gate: the route-group layouts validate the session itself. Skipped when
  // Supabase is not configured (local demo mode has no login).
  if (
    !isApiRoute &&
    isOwnPage &&
    isProtectedAppPath(pathname) &&
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    !hasSupabaseSessionCookie(
      request.cookies.getAll().map((c) => c.name),
      sessionCookieName(hostname),
    ) &&
    !isWarmUpRequest(request.method, request.headers, process.env.CRON_SECRET)
  ) {
    return NextResponse.redirect(
      new URL(loginRedirectPath(pathname, request.nextUrl.search), request.url),
      { status: 307 },
    );
  }

  // ---- Layer 1: platform address ----
  if (product) {
    if (isApiRoute) {
      return withProductHeaders(NextResponse.next(), product, hostname);
    }

    // `/` is the platform's own front door: home when signed in, /login when
    // not. The website keeps its home page.
    if (pathname === "/" && product !== "subscription") {
      return withProductHeaders(
        NextResponse.redirect(new URL(PLATFORM_HOME[product], request.url), { status: 307 }),
        product,
        hostname,
      );
    }

    // Unknown here: back to this platform's own start page.
    if (!isPathAllowedOnProduct(product, pathname)) {
      return withProductHeaders(
        NextResponse.redirect(
          new URL(PRODUCT_SUBDOMAINS[product].defaultLanding, request.url),
          { status: 307 },
        ),
        product,
        hostname,
      );
    }

    return withProductHeaders(NextResponse.next(), product, hostname);
  }

  // ---- Layer 2: reserved pass-through (no tenant context) ----
  const firstLabel = hostname.toLowerCase().split(":")[0].split(".")[0];
  // PROD-2: app.arconique.com (reserved) and tenant hosts get the same
  // `x-product` stamp as product subdomains, derived from the path, so
  // <html data-product> is set and portalled dialogs are styled.
  const pathUiProduct = isApiRoute ? null : uiProductForPath(pathname);
  if (RESERVED_SUBDOMAINS.has(firstLabel)) {
    const response = NextResponse.next();
    if (pathUiProduct) response.headers.set("x-product", pathUiProduct);
    response.headers.set("x-reserved", "true");
    response.headers.set("x-tenant-host", hostname);
    return response;
  }

  // ---- Layer 3: per-tenant slug (Stage 7.E behaviour) ----
  const tenantSlug = extractTenantSlug(hostname);
  const response = NextResponse.next();
  if (tenantSlug) {
    response.headers.set("x-tenant-slug", tenantSlug);
  }
  if (pathUiProduct) response.headers.set("x-product", pathUiProduct);
  response.headers.set("x-tenant-host", hostname);
  return response;
}

/**
 * Stage 10.7 Phase 4 #6 — HARD WRITE-BLOCK while "viewing as customer".
 *
 * The single central choke point for mutations: every Next server action and
 * every API route mutation is a non-GET request that passes through here. If
 * the request carries a cryptographically valid, unexpired impersonation
 * cookie (and the feature flag is on) it is refused with 403 — except the
 * one exit endpoint. Edge-safe: HMAC via WebCrypto, no DB (the DB-backed
 * session / allowlist re-check happens in getCurrentUserContext; this gate is
 * deliberately stricter-than-needed: a signed cookie alone blocks writes).
 * A forged cookie fails verification and is simply ignored here.
 *
 * Returns synchronously (unchanged behaviour) unless a non-safe request
 * carries the cookie, in which case it returns a Promise.
 */
function impersonationWriteGate(
  request: NextRequest,
): Promise<NextResponse | null> | null {
  const method = request.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null;
  const flag = process.env.PLATFORM_IMPERSONATION_ENABLED;
  if (!flag || !(flag === "1" || flag.toLowerCase() === "true")) return null;
  const token = request.cookies.get(IMPERSONATION_COOKIE)?.value;
  if (!token) return null;
  const pathname = request.nextUrl.pathname;
  return verifyImpersonationToken(
    token,
    process.env.SECURITY_ENCRYPTION_SECRET,
  ).then((payload) =>
    isImpersonationWriteBlocked(method, pathname, payload !== null)
      ? NextResponse.json(
          { ok: false, error: READ_ONLY_MESSAGE, code: "IMPERSONATION_READ_ONLY" },
          { status: 403 },
        )
      : null,
  );
}

/**
 * Stage 5 — read-only demo logins. Every non-GET request that carries a
 * Supabase session is checked: the access token's signature is verified
 * against the project's JWKS (so app_metadata cannot be forged or edited),
 * and a login flagged `demo_read_only` — or a token that fails verification —
 * may only POST to the sign-in / sign-out paths. JWKS outage → fail open.
 */
async function demoReadOnlyGate(request: NextRequest): Promise<NextResponse | null> {
  if (isSafeMethod(request.method)) return null;
  const pathname = request.nextUrl.pathname;
  if (isWriteAllowedPath(pathname)) return null;
  const token = extractAccessToken(
    request.cookies.getAll(),
    sessionCookieName(requestHost(request.headers)),
  );
  if (!token) return null;
  const result = await verifySupabaseJwt(token);
  if (result.status === "unavailable") return null;
  if (result.status === "valid" && !isDemoReadOnlyClaims(result.claims)) return null;
  return NextResponse.json(
    {
      ok: false,
      error:
        result.status === "invalid"
          ? "Your session could not be verified. Please sign in again."
          : DEMO_READ_ONLY_MESSAGE,
      code: result.status === "invalid" ? "SESSION_UNVERIFIED" : "DEMO_READ_ONLY",
    },
    { status: 403 },
  );
}

export function middleware(
  request: NextRequest,
): NextResponse | Promise<NextResponse> {
  if (!isSafeMethod(request.method)) {
    return demoReadOnlyGate(request).then((blocked) => {
      if (blocked) return blocked;
      const gate = impersonationWriteGate(request);
      if (gate) return gate.then((b) => b ?? routeMiddleware(request));
      return routeMiddleware(request);
    });
  }
  const gate = impersonationWriteGate(request);
  if (gate) {
    return gate.then((blocked) => blocked ?? routeMiddleware(request));
  }
  return routeMiddleware(request);
}

export const config = {
  matcher: [
    // Match everything except static assets served from /public. Without
    // these exclusions the host-aware allow-list bounces requests like
    // /manifest.json or /icons/* to `/` (defaultLanding), so the browser
    // receives HTML when it expects JSON / an image and surfaces a
    // "Manifest: Syntax error" or broken icon.
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.json|manifest-development\\.json|sw\\.js|robots\\.txt|sitemap\\.xml|icons/|fonts/|landing/|os/).*)",
  ],
};

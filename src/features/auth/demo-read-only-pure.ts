/**
 * Stage 5 — read-only demo logins.
 *
 * Demo logins (sales demos of "Arconique DEMO") can look at everything but
 * must not change anything. The flag lives in the login's Supabase
 * `app_metadata.demo_read_only` — writable only with the service role — and
 * therefore inside the signed access token. Middleware verifies the token
 * signature (see jwt-verify.ts) and refuses every non-GET request from such
 * a login, except signing in/out.
 *
 * Pure: runs in middleware (edge) and in unit tests.
 */

export const DEMO_READ_ONLY_MESSAGE =
  "This is a view-only demo. Changes are disabled — ask us for a trial company to try editing.";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Paths a read-only or broken session may still POST to (sign in / out). */
const WRITE_ALLOWED_PREFIXES = [
  "/login",
  "/auth/",
  "/reset-password",
  "/forgot-password",
  "/no-product-access",
];

export function isWriteAllowedPath(pathname: string): boolean {
  return WRITE_ALLOWED_PREFIXES.some((p) =>
    p.endsWith("/") ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`),
  );
}

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.has(method.toUpperCase());
}

const SESSION_COOKIE = /^(sb-[a-z0-9]+-auth-token)(?:\.(\d+))?$/i;

function base64UrlDecodeToString(input: string): string {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Pull the access token out of the @supabase/ssr session cookie(s):
 * `sb-<ref>-auth-token` or chunked `.0`, `.1`, …; value is JSON or
 * `base64-<base64url(JSON)>`; JSON is a session object or a legacy array.
 */
export function extractAccessToken(
  cookies: ReadonlyArray<{ name: string; value: string }>,
  /** Session cookie of this address; any Supabase session cookie when omitted. */
  expected?: string,
): string | null {
  const groups = new Map<string, Array<{ idx: number; value: string }>>();
  for (const c of cookies) {
    const m = SESSION_COOKIE.exec(c.name);
    if (!m || (expected && m[1] !== expected)) continue;
    const list = groups.get(m[1]) ?? [];
    list.push({ idx: m[2] === undefined ? -1 : Number(m[2]), value: c.value });
    groups.set(m[1], list);
  }
  for (const parts of groups.values()) {
    const whole = parts.find((p) => p.idx === -1);
    const raw = whole
      ? whole.value
      : parts
          .filter((p) => p.idx >= 0)
          .sort((a, b) => a.idx - b.idx)
          .map((p) => p.value)
          .join("");
    try {
      let text = decodeURIComponent(raw);
      if (text.startsWith("base64-")) text = base64UrlDecodeToString(text.slice(7));
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed) && typeof parsed[0] === "string") return parsed[0];
      if (parsed && typeof parsed === "object") {
        const t = (parsed as { access_token?: unknown }).access_token;
        if (typeof t === "string") return t;
      }
    } catch {
      // unparsable cookie → no token
    }
  }
  return null;
}

export function decodeJwtPart<T>(part: string): T | null {
  try {
    return JSON.parse(base64UrlDecodeToString(part)) as T;
  } catch {
    return null;
  }
}

export function isDemoReadOnlyClaims(claims: unknown): boolean {
  const meta = (claims as { app_metadata?: Record<string, unknown> } | null)?.app_metadata;
  return meta?.demo_read_only === true;
}

/** Optional per-login product restriction (demo logins: one product each). */
export function allowedProductsFromMetadata(
  appMetadata: Record<string, unknown> | null | undefined,
): string[] | null {
  const v = appMetadata?.allowed_products;
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
}

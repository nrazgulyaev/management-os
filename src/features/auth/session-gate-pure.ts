/**
 * SEC-1 (Stage 10.7 audit) — pure helpers for the auth wall.
 *
 * Before this module, `/dashboard/*` and `/development-os/*` rendered for
 * anonymous visitors: `enforceProductAccess()` passed them through and
 * `requireOrgId()` fell back to the ARCONIQUE_DEFAULT org, so a plain
 * `curl` received the internal organisation's KPIs, guests and investors.
 *
 * Kept free of `server-only` / Next imports so it runs in middleware and
 * in unit tests.
 */

import { isSessionCookie } from "@/lib/platform-hosts";

/** Path prefixes that always require a signed-in user. */
export const PROTECTED_APP_PREFIXES = ["/dashboard", "/development-os", "/platform"] as const;

export function isProtectedAppPath(pathname: string): boolean {
  return PROTECTED_APP_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Supabase SSR stores the session in `sb-<project-ref>-auth-token`, split
 * into `.0`, `.1`, … chunks when large. Presence is only a cheap first
 * gate in middleware — the layouts still validate the session itself.
 */
const SUPABASE_SESSION_COOKIE = /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i;

/** `expected`: the cookie this address uses (platform-hosts.ts); any Supabase session cookie when omitted. */
export function hasSupabaseSessionCookie(cookieNames: readonly string[], expected?: string): boolean {
  if (expected) return cookieNames.some((name) => isSessionCookie(name, expected));
  return cookieNames.some((name) => SUPABASE_SESSION_COOKIE.test(name));
}

/**
 * Our own keep-warm sweep (features/jobs/warm-routes-job.ts). Without this the
 * wall answered it with a redirect, so no page behind sign-in was ever warmed.
 * Skipping the cookie check gives it nothing: the layouts still find no signed-in user
 * and redirect.
 */
export function isWarmUpRequest(
  method: string,
  headers: { get(name: string): string | null },
  secret: string | undefined,
): boolean {
  return method === "HEAD" && Boolean(secret) && headers.get("x-warm-up") === "1" && headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Validates a post-login `next` target: only same-origin, absolute paths
 * inside the app (no `//host`, no `/\host`, no scheme, no control chars),
 * so the login form cannot be turned into an open redirect.
 */
export function safeNextPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value.length === 0 || value.length > 2048) return null;
  if (!value.startsWith("/")) return null;
  if (value.startsWith("//") || value.startsWith("/\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  // The login screens themselves are never a useful destination.
  if (value === "/login" || value.startsWith("/login/") || value.startsWith("/login?")) return null;
  return value;
}

/** Build `/login?next=…` for a protected path (keeps the query string). */
export function loginRedirectPath(pathname: string, search = ""): string {
  const next = safeNextPath(`${pathname}${search}`);
  return next ? `/login?next=${encodeURIComponent(next)}` : "/login";
}

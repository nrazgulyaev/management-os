import "server-only";

import { headers } from "next/headers";

/**
 * Origin used in links that Supabase Auth e-mails (password recovery).
 *
 * In production we use the configured APP_BASE_URL (https://app.arconique.com)
 * instead of the request's Host header:
 *   - the link always points at the real app, whatever host the request
 *     came in on (preview URL, apex domain, proxy);
 *   - a spoofed Host / X-Forwarded-Host cannot turn a victim's recovery
 *     e-mail into a link to someone else's domain.
 *
 * Supabase still only honours `redirectTo` when it is listed under
 * Authentication → URL Configuration → Redirect URLs; otherwise it falls
 * back to the project's Site URL (AUTH-1: that was http://localhost:3000).
 */
export async function authEmailLinkOrigin(): Promise<string> {
  const configured = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured && process.env.NODE_ENV === "production") return configured;

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto =
    h.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`;
}

/** Recovery-link target: /auth/confirm establishes the session, then /reset-password. */
export async function passwordRecoveryRedirectUrl(): Promise<string> {
  return `${await authEmailLinkOrigin()}/auth/confirm?next=/reset-password`;
}

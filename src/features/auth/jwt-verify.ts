/**
 * Stage 5 — verify a Supabase access token's signature against the
 * project's public JWKS (ES256), using Web Crypto only (edge + node).
 *
 * Expiry is deliberately NOT checked: we only need to know the claims are
 * genuine (an expired but genuine token is refreshed downstream with the
 * same app_metadata). An unverifiable token is reported as "invalid" so the
 * caller can fail closed; a JWKS outage is "unavailable" (fail open).
 */
import { decodeJwtPart } from "./demo-read-only-pure";

type Jwk = JsonWebKey & { kid?: string; alg?: string };
let cache: { keys: Jwk[]; at: number } | null = null;
let lastMissRefetch = 0;
const TTL_MS = 10 * 60_000;

async function loadJwks(force = false): Promise<Jwk[] | null> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.keys;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return null;
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/auth/v1/.well-known/jwks.json`, {
      headers: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
        ? { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY }
        : undefined,
    });
    if (!res.ok) return cache?.keys ?? null;
    const json = (await res.json()) as { keys?: Jwk[] };
    cache = { keys: json.keys ?? [], at: Date.now() };
    return cache.keys;
  } catch {
    return cache?.keys ?? null;
  }
}

function b64urlBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export type VerifyResult =
  | { status: "valid"; claims: Record<string, unknown> }
  | { status: "invalid" }
  | { status: "unavailable" };

export async function verifySupabaseJwt(token: string): Promise<VerifyResult> {
  const parts = token.split(".");
  if (parts.length !== 3) return { status: "invalid" };
  const header = decodeJwtPart<{ alg?: string; kid?: string }>(parts[0]);
  const claims = decodeJwtPart<Record<string, unknown>>(parts[1]);
  if (!header || !claims) return { status: "invalid" };

  let keys = await loadJwks();
  if (!keys) return { status: "unavailable" };
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk && Date.now() - lastMissRefetch > 60_000) {
    lastMissRefetch = Date.now();
    keys = (await loadJwks(true)) ?? keys;
    jwk = keys.find((k) => k.kid === header.kid);
  }
  // Only ES256 is accepted: a token claiming another alg (e.g. a forged
  // HS256 token) cannot be verified here and counts as invalid.
  if (!jwk || header.alg !== "ES256" || jwk.kty !== "EC") return { status: "invalid" };

  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      b64urlBytes(parts[2]) as BufferSource,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`) as BufferSource,
    );
    return ok ? { status: "valid", claims } : { status: "invalid" };
  } catch {
    return { status: "invalid" };
  }
}

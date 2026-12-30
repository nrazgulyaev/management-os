/**
 * Stage 10.7 Phase 4 #6 — signed impersonation cookie (pure, WebCrypto only).
 *
 * Used by BOTH the Node server code and the Edge middleware, so it relies
 * solely on `globalThis.crypto.subtle` (no `node:crypto`, no `server-only`).
 *
 * Token = base64url(JSON payload) + "." + base64url(HMAC-SHA256(payloadB64)).
 * The signing key is derived from a server secret (SECURITY_ENCRYPTION_SECRET)
 * with a domain-separation prefix so the same secret is never used raw.
 * A client can read the payload but cannot alter or mint one.
 */

export const IMPERSONATION_COOKIE = "__platform_impersonation";
/** Hard ceiling on a session — the spec caps it at 60 minutes. */
export const IMPERSONATION_MAX_TTL_SECONDS = 60 * 60;
/** Clock-skew allowance when sanity-checking iat. */
const SKEW_SECONDS = 60;

export interface ImpersonationTokenPayload {
  v: 1;
  /** platform_impersonation_sessions.id */
  sid: string;
  /** app_users.id of the operator (must equal the live session's user). */
  aid: string;
  /** Target organization id. */
  oid: string;
  /** Target organization code (display only). */
  oc: string;
  /** Operator email at start time (display only — never trusted). */
  em: string;
  /** Issued-at / expiry, epoch SECONDS. */
  iat: number;
  exp: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(str: string): Uint8Array | null {
  try {
    const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
    const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(`platform-impersonation-v1:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

export async function signImpersonationToken(
  payload: ImpersonationTokenPayload,
  secret: string,
): Promise<string> {
  if (!secret || secret.length < 32) {
    throw new Error("Impersonation signing secret missing or too short");
  }
  const body = b64urlEncode(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), enc.encode(body));
  return `${body}.${b64urlEncode(new Uint8Array(sig))}`;
}

function isUuid(v: unknown): v is string {
  return (
    typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  );
}

/**
 * Verify signature + shape + expiry. Returns the payload or null — never
 * throws. `nowMs` is injectable for tests.
 */
export async function verifyImpersonationToken(
  token: string | null | undefined,
  secret: string | null | undefined,
  nowMs: number = Date.now(),
): Promise<ImpersonationTokenPayload | null> {
  if (!token || !secret || secret.length < 32) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sigB64] = parts;
  const sig = b64urlDecode(sigB64);
  if (!sig) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret, "verify"),
      sig as BufferSource,
      enc.encode(body),
    );
  } catch {
    return null;
  }
  if (!ok) return null;
  const raw = b64urlDecode(body);
  if (!raw) return null;
  let p: Partial<ImpersonationTokenPayload>;
  try {
    p = JSON.parse(dec.decode(raw));
  } catch {
    return null;
  }
  if (
    p.v !== 1 ||
    !isUuid(p.sid) ||
    !isUuid(p.aid) ||
    !isUuid(p.oid) ||
    typeof p.oc !== "string" ||
    typeof p.em !== "string" ||
    typeof p.iat !== "number" ||
    typeof p.exp !== "number"
  ) {
    return null;
  }
  const nowS = Math.floor(nowMs / 1000);
  if (p.exp <= nowS) return null; // expired
  if (p.exp - p.iat > IMPERSONATION_MAX_TTL_SECONDS) return null; // over-long TTL
  if (p.iat > nowS + SKEW_SECONDS) return null; // minted in the future
  return p as ImpersonationTokenPayload;
}

// ----------------------------------------------------------------------------
// Edge-middleware write gate (pure parts)
// ----------------------------------------------------------------------------

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The one endpoint that must keep working while viewing as a customer. */
export const IMPERSONATION_EXIT_PATH = "/api/platform/impersonation/end";

/** Opens the customer view on the platform the customer uses. */
export const IMPERSONATION_ENTER_PATH = "/api/platform/impersonation/enter";

/**
 * Should this request be refused because a (cryptographically valid)
 * impersonation session is active? Pure decision — the caller supplies the
 * verification result.
 */
export function isImpersonationWriteBlocked(
  method: string,
  pathname: string,
  tokenValid: boolean,
): boolean {
  if (!tokenValid) return false;
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  if (pathname === IMPERSONATION_EXIT_PATH) return false;
  return true;
}

export const READ_ONLY_MESSAGE =
  "Read-only while viewing as customer. Exit the customer view to make changes.";

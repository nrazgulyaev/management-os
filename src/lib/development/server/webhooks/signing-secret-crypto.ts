import {
  decryptCredentials,
  encryptCredentials,
  isEncryptedBlob,
} from "@/lib/channel-manager/credentials-crypto";
import { isProduction, stayLinkKmsSecret } from "@/lib/env";

/**
 * SEC-5 — outbound webhook signing secrets were stored in plaintext. They
 * are HMAC keys (the dispatcher needs the raw value), so they are sealed
 * with AES-256-GCM under STAY_LINK_KMS_SECRET, the same envelope used for
 * channel / payment / messaging credentials.
 *
 * Stored form: `enc:v1:` + JSON envelope. Rows written before this change
 * hold the raw `whsec_…` value; `openSigningSecret` still accepts them so
 * deliveries keep working until `npm run backfill:encrypt-webhook-secrets`
 * re-seals them.
 *
 * No `server-only` import: the backfill script and tests import it. It
 * holds no request state; the key comes from the environment.
 */
const PREFIX = "enc:v1:";
const DEV_FALLBACK_SECRET = "arconique:DEV-ONLY:do-not-use-in-prod:32-bytes-minimum";

function kmsSecret(): string {
  const s = stayLinkKmsSecret();
  if (s) return s;
  if (isProduction()) {
    throw new Error("Webhook secret encryption refused: STAY_LINK_KMS_SECRET missing in production.");
  }
  return DEV_FALLBACK_SECRET;
}

export function isSealedSigningSecret(stored: string): boolean {
  return stored.startsWith(PREFIX);
}

export function sealSigningSecret(plaintext: string): string {
  return PREFIX + JSON.stringify(encryptCredentials(plaintext, kmsSecret()));
}

export function openSigningSecret(stored: string): string {
  if (!isSealedSigningSecret(stored)) return stored; // legacy plaintext row
  const blob: unknown = JSON.parse(stored.slice(PREFIX.length));
  if (!isEncryptedBlob(blob)) throw new Error("Malformed sealed webhook secret");
  return decryptCredentials(blob, kmsSecret());
}

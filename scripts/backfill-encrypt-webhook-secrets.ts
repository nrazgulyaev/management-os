/**
 * SEC-5 — one-time backfill: seal plaintext outbound-webhook signing
 * secrets (webhook_subscriptions.signing_secret) at rest.
 *
 * The app now writes sealed secrets (`enc:v1:` + AES-256-GCM envelope under
 * STAY_LINK_KMS_SECRET) and the dispatcher reads through
 * openSigningSecret(), which still accepts legacy plaintext rows — so
 * nothing breaks before this runs. Integrators keep the same secret: the
 * value is re-sealed, not rotated.
 *
 * Idempotent: already-sealed rows are skipped.
 *
 * Run (production):  npm run backfill:encrypt-webhook-secrets
 * REQUIRES STAY_LINK_KMS_SECRET (same value the app uses).
 */

import postgres from "postgres";
import {
  isSealedSigningSecret,
  openSigningSecret,
  sealSigningSecret,
} from "@/lib/development/server/webhooks/signing-secret-crypto";

const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error("DIRECT_URL / DATABASE_URL not set — cannot connect.");
  process.exit(1);
}

async function main() {
  // Fail before touching rows if the key is missing / unusable.
  openSigningSecret(sealSigningSecret("whsec_selftest"));

  const sql = postgres(url!, { max: 1, prepare: false });
  let sealed = 0;
  let skipped = 0;
  try {
    const rows = await sql<Array<{ id: string; signing_secret: string }>>`
      SELECT id, signing_secret FROM webhook_subscriptions
    `;
    for (const row of rows) {
      if (isSealedSigningSecret(row.signing_secret)) {
        skipped++;
        continue;
      }
      const next = sealSigningSecret(row.signing_secret);
      if (openSigningSecret(next) !== row.signing_secret) {
        throw new Error(`round-trip check failed for subscription ${row.id}`);
      }
      await sql`
        UPDATE webhook_subscriptions
           SET signing_secret = ${next}, updated_at = now()
         WHERE id = ${row.id} AND signing_secret = ${row.signing_secret}
      `;
      sealed++;
    }
    console.log(`webhook secrets: ${sealed} sealed, ${skipped} already sealed`);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

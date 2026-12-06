import "server-only";

import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { channelConnections } from "@/lib/db/schema/channel-manager";
import { stayLinkKmsSecret, isProduction } from "@/lib/env";
import { decryptCredentials, isEncryptedBlob } from "./credentials-crypto";
import type { ChannelCredentials } from "./types";

/**
 * Channel-connection credentials — server-only, never an RPC.
 *
 * Before: `decryptConnectionCredentials` lived in the "use server"
 * actions module (an RPC that returned plaintext OTA secrets to the
 * caller) and required a signed-in user, so cron syncs and OTA webhooks —
 * which have no session — always fell back to the DryRun provider:
 * availability/rates "synced" to nothing, reservations were never pulled,
 * and every real webhook failed signature verification.
 *
 * Now callers pass the org that owns the connection (the connection row's
 * own `organization_id` for cron/webhook paths, the caller's org for UI
 * actions after their auth check); the lookup is scoped to it.
 */

const DEV_FALLBACK_SECRET = "arconique:DEV-ONLY:do-not-use-in-prod:32-bytes-minimum";

export function channelCredentialsSecret(): string {
  const s = stayLinkKmsSecret();
  if (s) return s;
  if (isProduction()) {
    throw new Error(
      "Channel credentials encryption refused: STAY_LINK_KMS_SECRET missing in production.",
    );
  }
  return DEV_FALLBACK_SECRET;
}

/**
 * Decrypted credentials of a connection, or null when it has none (DryRun
 * connection). Throws when stored credentials cannot be decrypted — callers
 * must surface that as a sync error, not silently downgrade to DryRun.
 */
export async function openConnectionCredentials(
  connectionId: string,
  organizationId: string,
): Promise<ChannelCredentials | null> {
  const db = requireDb();
  const [row] = await db
    .select({ credentials: channelConnections.credentials })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, connectionId),
        eq(channelConnections.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!row?.credentials) return null;
  if (!isEncryptedBlob(row.credentials)) {
    // Legacy / dev — never expected in production.
    return row.credentials as unknown as ChannelCredentials;
  }
  const json = decryptCredentials(row.credentials, channelCredentialsSecret());
  return JSON.parse(json) as ChannelCredentials;
}

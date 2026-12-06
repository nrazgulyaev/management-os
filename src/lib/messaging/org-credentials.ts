import "server-only";

/**
 * PROD-7 — per-organization credentials for the unified messaging stack.
 *
 * Before: the inbound webhook pinned every message to ARCONIQUE_DEFAULT and
 * read credentials only from a global env blob that no route supplied, so
 * every webhook answered 401 and the unified inbox could never fill; outbound
 * replies read the same global env blob (one tenant's keys for everyone).
 *
 * Now credentials live per org in `oauth_connections`
 * (`provider = 'messaging_<channel>'`, encrypted envelope in access_token,
 * same STAY_LINK_KMS_SECRET envelope as the channel manager). For WhatsApp the
 * already-shipped per-tenant Twilio connection (`provider='twilio_whatsapp'`,
 * saved from /development-os/settings/whatsapp) is honoured too, so a tenant
 * that connected Twilio needs no second setup.
 *
 * This module is server-only: it returns plaintext secrets and must never be
 * reachable as a Server Action.
 */

import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { oauthConnections } from "@/lib/db/schema/bulk-import";
import type { MessagingChannel } from "@/lib/db/schema/messaging";
import {
  decryptCredentials,
  isEncryptedBlob,
} from "@/lib/channel-manager/credentials-crypto";
import { stayLinkKmsSecret } from "@/lib/env";
import type { MessagingCredentials } from "./types";
import type { OrgMessagingConnection } from "./inbound-routing";

export type { OrgMessagingConnection } from "./inbound-routing";

/** oauth_connections.provider value for a unified-messaging channel. */
export function messagingConnectionProvider(channel: MessagingChannel): string {
  return `messaging_${channel}`;
}

/** The legacy per-tenant Twilio WhatsApp connection (settings/whatsapp). */
const TWILIO_WHATSAPP_PROVIDER = "twilio_whatsapp";

/** Decrypt a stored envelope. Null on any failure — never throws, never logs secrets. */
export function decryptMessagingBlob(
  stored: string | null | undefined,
  secret: string,
): unknown {
  if (!stored) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!isEncryptedBlob(parsed)) return null;
    return JSON.parse(decryptCredentials(parsed, secret));
  } catch {
    return null;
  }
}

/** Map a stored bundle to MessagingCredentials for the given channel, or null. */
function toCredentials(
  channel: MessagingChannel,
  provider: string,
  bundle: unknown,
): MessagingCredentials | null {
  if (!bundle || typeof bundle !== "object") return null;
  const b = bundle as Record<string, unknown>;
  if (provider === TWILIO_WHATSAPP_PROVIDER) {
    if (channel !== "whatsapp") return null;
    const accountSid = b.twilioAccountSid;
    const authToken = b.twilioAuthToken;
    const fromNumber = b.whatsappFromNumber;
    if (typeof accountSid !== "string" || typeof authToken !== "string" || typeof fromNumber !== "string") {
      return null;
    }
    return { channel: "whatsapp", provider: "twilio", accountSid, authToken, fromNumber };
  }
  // messaging_<channel>: the bundle IS a MessagingCredentials object.
  if (b.channel !== channel) return null;
  return b as unknown as MessagingCredentials;
}

function providersFor(channel: MessagingChannel): string[] {
  const own = messagingConnectionProvider(channel);
  return channel === "whatsapp" ? [own, TWILIO_WHATSAPP_PROVIDER] : [own];
}

/**
 * Credentials an org uses to SEND on a channel. A dedicated
 * `messaging_<channel>` connection wins over the legacy Twilio WhatsApp one.
 * Null when the org has not connected the channel (caller degrades to DryRun
 * and reports it honestly).
 */
export async function loadOrgMessagingCredentials(
  organizationId: string,
  channel: MessagingChannel,
): Promise<MessagingCredentials | null> {
  const db = getDb();
  const secret = stayLinkKmsSecret();
  if (!db || !secret) return null;
  const providers = providersFor(channel);
  const rows = await db
    .select({ provider: oauthConnections.provider, accessToken: oauthConnections.accessToken })
    .from(oauthConnections)
    .where(
      and(
        eq(oauthConnections.organizationId, organizationId),
        inArray(oauthConnections.provider, providers),
        eq(oauthConnections.isActive, true),
      ),
    )
    .orderBy(desc(oauthConnections.updatedAt));
  for (const provider of providers) {
    for (const row of rows.filter((r) => r.provider === provider)) {
      const creds = toCredentials(channel, provider, decryptMessagingBlob(row.accessToken, secret));
      if (creds) return creds;
    }
  }
  return null;
}

/**
 * Every active connection for a channel, across all orgs. Used ONLY by the
 * inbound webhook, which identifies the tenant by which connection's own
 * secret verifies the request (and, when several do, by the routing id in
 * the payload). Never expose the result to a client.
 */
export async function listInboundMessagingConnections(
  channel: MessagingChannel,
): Promise<OrgMessagingConnection[]> {
  const db = getDb();
  const secret = stayLinkKmsSecret();
  if (!db || !secret) return [];
  const rows = await db
    .select({
      id: oauthConnections.id,
      organizationId: oauthConnections.organizationId,
      provider: oauthConnections.provider,
      accessToken: oauthConnections.accessToken,
    })
    .from(oauthConnections)
    .where(
      and(
        inArray(oauthConnections.provider, providersFor(channel)),
        eq(oauthConnections.isActive, true),
      ),
    );
  const out: OrgMessagingConnection[] = [];
  for (const row of rows) {
    const credentials = toCredentials(channel, row.provider, decryptMessagingBlob(row.accessToken, secret));
    if (credentials) {
      out.push({ organizationId: row.organizationId, connectionId: row.id, credentials });
    }
  }
  return out;
}

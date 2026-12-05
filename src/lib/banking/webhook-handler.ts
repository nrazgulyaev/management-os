import "server-only";

import { type NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { bankConnections, type BankProviderName } from "@/lib/db/schema/banking";
import { recordAuditEvent } from "@/features/audit/services";
import { openCredentials } from "@/lib/secure-connection-credentials";
import { selectBankProvider } from "./select-provider";
import { verifyRevolutWebhook } from "./providers/revolut/provider";
import { syncTransactionsForConnection } from "./service";
import type { BankCredentials } from "./types";

/**
 * Banking webhook (Revolut, Wise) — INT-1.
 *
 * Before: the provider was built with NO credentials (DryRun), so every
 * webhook failed verification → 401, silently. Now:
 *
 *   1. Verify against each of this provider's org connections using that
 *      connection's own encrypted webhook secret (Revolut: HMAC over
 *      `v1.<timestamp>.<body>` with the 5-minute replay window). The secret
 *      that verifies identifies the org; nothing is taken from the body.
 *   2. Unverifiable → 401 + `banking.webhook.rejected` audit.
 *   3. Verified → run the existing, deduplicating transaction sync for THAT
 *      connection (scoped to its org) — the webhook is a "sync now" trigger,
 *      so transactions land through the same path as the scheduled sync.
 */
export interface BankWebhookConfig {
  provider: BankProviderName;
  /** Header carrying the signature payload. */
  signatureHeader: string;
  /** Header carrying the signed timestamp (Revolut). */
  timestampHeader?: string;
}

export async function handleBankingWebhook(
  request: NextRequest,
  config: BankWebhookConfig,
) {
  const rawBody = await request.text();
  const signature = request.headers.get(config.signatureHeader) ?? "";
  const timestamp = config.timestampHeader
    ? (request.headers.get(config.timestampHeader) ?? "")
    : "";

  const db = getDb();
  if (!db) {
    return NextResponse.json({ ok: false, error: "database_not_configured" }, { status: 503 });
  }

  let match: { id: string; organizationId: string; credentials: BankCredentials } | null = null;
  if (signature) {
    const connections = await db
      .select({
        id: bankConnections.id,
        organizationId: bankConnections.organizationId,
        credentials: bankConnections.credentials,
      })
      .from(bankConnections)
      .where(and(eq(bankConnections.provider, config.provider), ne(bankConnections.status, "archived")));
    for (const c of connections) {
      const creds = openCredentials<BankCredentials>(c.credentials);
      if (!creds || creds.provider !== config.provider) continue;
      const secret = (creds as { webhookSecret?: string }).webhookSecret ?? "";
      if (!secret) continue;
      const ok =
        config.provider === "revolut"
          ? verifyRevolutWebhook({ rawBody, timestamp, signature, secret })
          : (selectBankProvider(config.provider, creds).verifyWebhook?.(rawBody, signature, secret) ?? false);
      if (ok) {
        match = { id: c.id, organizationId: c.organizationId, credentials: creds };
        break;
      }
    }
  }

  if (!match) {
    await recordAuditEvent({
      actorUserId: null,
      action: "banking.webhook.rejected",
      entityType: "bank_webhook",
      entityId: null,
      after: {
        provider: config.provider,
        reason: signature ? "no_connection_secret_matches" : "missing_signature",
      },
    });
    return NextResponse.json({ ok: false, error: "signature_verification_failed" }, { status: 401 });
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const event = selectBankProvider(config.provider, match.credentials).parseWebhook?.(parsed) ?? null;

  // Pull through the normal (deduplicating) sync for this org's connection.
  let synced: { ok: boolean; inserted?: number; error?: string } = { ok: false };
  try {
    const r = await syncTransactionsForConnection(match.id, match.organizationId);
    synced = { ok: r.ok, inserted: r.inserted, error: r.error };
  } catch (err) {
    synced = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  await recordAuditEvent({
    actorUserId: null,
    action: `banking.webhook.${config.provider}`,
    entityType: "bank_connection",
    entityId: match.id,
    after: {
      eventType: event?.eventType ?? "unknown",
      hasTransaction: !!event?.transaction,
      syncOk: synced.ok,
      inserted: synced.inserted ?? 0,
      syncError: synced.error ?? null,
    },
    metadata: { organizationId: match.organizationId },
  });

  // 200 even when the pull failed: the event is verified and audited; the
  // provider should not retry-storm us while the scheduled sync catches up.
  return NextResponse.json({ ok: true, eventType: event?.eventType ?? "unknown", synced: synced.ok });
}

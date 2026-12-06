import "server-only";

import { type NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { selectMessagingProvider } from "./select-provider";
import { handleIncomingMessage } from "./service";
import { listInboundMessagingConnections } from "./org-credentials";
import {
  connectionVerifyTokens,
  parseInboundBody,
  pickInboundConnection,
  verificationSecret,
} from "./inbound-routing";
import { logger } from "@/lib/observability/logger";
import type { MessagingChannel } from "./types";

/**
 * Stage 6.P2.F — Shared messaging-webhook entry point.
 *
 * Each per-channel route is a thin wrapper that:
 *   1. Reads the raw body + signature header (header name varies per
 *      channel — caller supplies the right key).
 *   2. Loads every org's connection for the channel (org-credentials).
 *   3. Verifies the signature with EACH connection's own secret; the
 *      connection that verifies identifies the tenant (PROD-7).
 *   4. Parses the webhook into IncomingMessage[] and feeds each
 *      through MessagingService.handleIncomingMessage.
 *   5. Returns 200 quickly so the channel doesn't retry.
 *
 * Per security best practice: 401 on signature failure so channels
 * back off; 200 on success even when the parser yields no messages
 * (e.g. status receipts only).
 */

export interface MessagingWebhookConfig {
  channel: MessagingChannel;
  /** HTTP header carrying the signature. */
  signatureHeader: string;
  /** Optional Meta verify-token handshake support. */
  metaVerifyToken?: string;
}

export async function handleMessagingWebhook(
  request: NextRequest,
  config: MessagingWebhookConfig,
): Promise<NextResponse> {
  // Meta-style GET verification handshake. Meta hits the route with
  // ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
  // and expects the challenge echoed back.
  if (request.method === "GET") {
    const url = new URL(request.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    // Accept the platform env token or any connected org's own verify token.
    const accepted = [
      ...(config.metaVerifyToken ? [config.metaVerifyToken] : []),
      ...connectionVerifyTokens(
        await listInboundMessagingConnections(config.channel),
      ),
    ];
    if (mode === "subscribe" && token && challenge && accepted.includes(token)) {
      return new NextResponse(challenge, { status: 200 });
    }
    return NextResponse.json(
      { error: "verify token mismatch" },
      { status: 403 },
    );
  }

  const db = getDb();
  if (!db) {
    return NextResponse.json(
      { error: "database unavailable" },
      { status: 503 },
    );
  }
  if (config.channel === "email") {
    // Gmail inbound is polling-only (no push verification exists yet);
    // Resend only posts delivery receipts. Say so instead of a fake 401.
    return NextResponse.json(
      { error: "email inbound is polling-only; webhook not supported" },
      { status: 501 },
    );
  }
  const rawBody = await request.text();
  const signature = request.headers.get(config.signatureHeader) ?? "";

  // PROD-7: no hardcoded tenant. The org is the one whose OWN connection
  // secret verifies this request; when several verify (one Meta app shared by
  // many tenants), the receiving account id in the payload decides.
  const connections = await listInboundMessagingConnections(config.channel);
  const verified = connections.filter((c) => {
    const provider = selectMessagingProvider(config.channel, c.credentials);
    try {
      return provider.verifyWebhook(
        rawBody,
        signature,
        verificationSecret(c.credentials, request.url),
      );
    } catch {
      return false;
    }
  });
  if (verified.length === 0) {
    return NextResponse.json(
      { error: "invalid signature" },
      { status: 401 },
    );
  }

  const payload = parseInboundBody(rawBody);
  if (!payload) {
    return NextResponse.json(
      { error: "payload is not JSON or form-encoded" },
      { status: 400 },
    );
  }

  const match = pickInboundConnection(verified, payload);
  if (!match) {
    logger.error("Inbound webhook matched several organizations; not ingested", {
      area: "messaging.webhook",
      channel: config.channel,
      candidates: verified.length,
    });
    // 200 so the channel does not retry-storm a configuration problem.
    return NextResponse.json({ ok: false, error: "ambiguous receiving account" }, { status: 200 });
  }
  const organizationId = match.organizationId;
  const provider = selectMessagingProvider(config.channel, match.credentials);

  const messages = provider.parseWebhook(payload);
  if (!messages || messages.length === 0) {
    // No new messages — probably a status receipt. Return 200 so the
    // channel doesn't retry; status-sync cron picks it up via
    // provider-specific paths.
    return NextResponse.json({ ok: true, ingested: 0 }, { status: 200 });
  }

  let created = 0;
  let skipped = 0;
  let failed = 0;
  for (const m of messages) {
    try {
      const result = await handleIncomingMessage({
        organizationId,
        message: m,
      });
      if (result.outcome === "created") created++;
      else if (
        result.outcome === "echo_skipped" ||
        result.outcome === "duplicate_skipped"
      ) {
        skipped++;
      } else {
        failed++;
      }
    } catch (e) {
      logger.error("Inbound webhook message handling failed", {
        area: "messaging.webhook",
        error: e instanceof Error ? e.message : "unknown error",
      });
      failed++;
    }
  }

  return NextResponse.json(
    { ok: true, created, skipped, failed },
    { status: 200 },
  );
}

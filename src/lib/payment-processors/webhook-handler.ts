import "server-only";

import { type NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  paymentIntents,
  paymentProcessorConnections,
  type PaymentProviderName,
} from "@/lib/db/schema/payment-processors";
import { paymentWebhookEvents } from "@/lib/db/schema/payments";
import { recordAuditEvent } from "@/features/audit/services";
import { openCredentials } from "@/lib/secure-connection-credentials";
import { selectPaymentProvider } from "./select-provider";
import type { PaymentCredentials } from "./types";

/**
 * Generic payment-processor webhook (Stripe, Wise Payments) — INT-1.
 *
 * Before: the handler built the provider with NO credentials (DryRun), so
 * every inbound webhook failed verification → 401, nothing was stored and
 * nothing was audited. Now:
 *
 *   1. Verify against each of this provider's org connections (the org's own
 *      encrypted webhook secret). A signature only one org's secret can
 *      produce identifies that org — no org id is ever taken from the body.
 *   2. Unverifiable → 401 + `payments.webhook.rejected` audit (visible).
 *   3. Verified → stored in payment_webhook_events under that org
 *      (idempotent on provider + event id), audited, and — when it refers to
 *      a payment intent of that connection — the intent's lifecycle state is
 *      updated. Money settlement stays with the Xendit path
 *      (/api/webhooks/xendit), the launch PSP; no intents are created on
 *      these providers yet, so nothing here settles money.
 */
export interface PaymentWebhookConfig {
  provider: PaymentProviderName;
  /** Header carrying the signature payload. */
  signatureHeader: string;
}

type Verified = {
  connectionId: string;
  organizationId: string;
  credentials: PaymentCredentials;
};

export async function handlePaymentWebhook(
  request: NextRequest,
  config: PaymentWebhookConfig,
) {
  const rawBody = await request.text();
  const signature = request.headers.get(config.signatureHeader) ?? "";

  const db = getDb();
  if (!db) {
    return NextResponse.json({ ok: false, error: "database_not_configured" }, { status: 503 });
  }

  let verified: Verified | null = null;
  if (signature) {
    const connections = await db
      .select({
        id: paymentProcessorConnections.id,
        organizationId: paymentProcessorConnections.organizationId,
        credentials: paymentProcessorConnections.credentials,
      })
      .from(paymentProcessorConnections)
      .where(
        and(
          eq(paymentProcessorConnections.provider, config.provider),
          ne(paymentProcessorConnections.status, "archived"),
        ),
      );
    for (const c of connections) {
      const creds = openCredentials<PaymentCredentials>(c.credentials);
      if (!creds || creds.provider !== config.provider) continue;
      const provider = selectPaymentProvider(config.provider, creds);
      // Secret comes from the connection itself (provider falls back to
      // creds.webhookSecret when the argument is empty).
      if (provider.verifyWebhook(rawBody, signature, "")) {
        verified = { connectionId: c.id, organizationId: c.organizationId, credentials: creds };
        break;
      }
    }
  }

  if (!verified) {
    await recordAuditEvent({
      actorUserId: null,
      action: "payments.webhook.rejected",
      entityType: "payment_webhook",
      entityId: null,
      after: {
        provider: config.provider,
        reason: signature ? "no_connection_secret_matches" : "missing_signature",
      },
    });
    return NextResponse.json({ ok: false, error: "signature_verification_failed" }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const provider = selectPaymentProvider(config.provider, verified.credentials);
  const event = provider.parseWebhook(payload);
  const externalEventId = typeof payload["id"] === "string" ? (payload["id"] as string) : null;
  const eventType = event?.eventType ?? (typeof payload["type"] === "string" ? (payload["type"] as string) : "unknown");

  // Store first (idempotent on provider + external event id).
  const [stored] = await db
    .insert(paymentWebhookEvents)
    .values({
      organizationId: verified.organizationId,
      providerKey: config.provider,
      externalEventId,
      eventType,
      payloadJson: payload,
      status: "received",
    })
    .onConflictDoNothing()
    .returning({ id: paymentWebhookEvents.id });
  if (!stored) {
    return NextResponse.json({ ok: true, idempotent: true });
  }

  let intentUpdated = false;
  if (event?.externalIntentId && event.lifecycleState) {
    const [intent] = await db
      .select({ id: paymentIntents.id, lifecycleState: paymentIntents.lifecycleState })
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.externalIntentId, event.externalIntentId),
          eq(paymentIntents.processorConnectionId, verified.connectionId),
          eq(paymentIntents.organizationId, verified.organizationId),
        ),
      )
      .limit(1);
    if (intent && intent.lifecycleState !== event.lifecycleState && intent.lifecycleState !== "succeeded") {
      const now = new Date();
      await db
        .update(paymentIntents)
        .set({ lifecycleState: event.lifecycleState, rawPayload: payload as never, updatedAt: now })
        .where(and(eq(paymentIntents.id, intent.id), eq(paymentIntents.organizationId, verified.organizationId)));
      intentUpdated = true;
    }
  }

  const now = new Date();
  await db
    .update(paymentWebhookEvents)
    .set({ status: intentUpdated ? "processed" : "ignored", processedAt: now })
    .where(eq(paymentWebhookEvents.id, stored.id));
  await db
    .update(paymentProcessorConnections)
    .set({ lastEventAt: now, updatedAt: now })
    .where(eq(paymentProcessorConnections.id, verified.connectionId));

  await recordAuditEvent({
    actorUserId: null,
    action: `payments.webhook.${config.provider}`,
    entityType: "payment_webhook",
    entityId: stored.id,
    after: { eventType, externalEventId, intentUpdated },
    metadata: { organizationId: verified.organizationId, connectionId: verified.connectionId },
  });

  return NextResponse.json({ ok: true, stored: true, intentUpdated });
}

import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  webhookSubscriptions,
  webhookDeliveryLog,
} from "@/lib/db/schema/saas";
import { dispatchWebhookDelivery } from "./webhook-dispatcher";

/**
 * SEC-5 — non-RPC core. NOT a "use server" module, so nothing here is
 * callable from the browser. Callers must already have resolved the org
 * from a trusted source (session in webhook-actions.ts, API key in
 * /api/v1/webhooks/test).
 */
/**
 * Fire a test event to a subscription's endpoint. Inserts a delivery
 * row with `event_type = "test.ping"` and immediately attempts delivery
 * (synchronous) so the UI can show the result.
 */
export async function testFireWebhookForOrg(args: {
  subscriptionId: string;
  organizationId: string;
}) {
  const db = getDb();
  if (!db) return { ok: false as const, error: "DB not configured" };
  const subRows = await db
    .select()
    .from(webhookSubscriptions)
    .where(
      and(
        eq(webhookSubscriptions.id, args.subscriptionId),
        eq(webhookSubscriptions.organizationId, args.organizationId),
      ),
    )
    .limit(1);
  const sub = subRows[0];
  if (!sub) return { ok: false as const, error: "Subscription not found" };
  if (!sub.isActive) {
    return { ok: false as const, error: "Subscription is inactive" };
  }

  const payload = {
    event: "test.ping",
    organizationId: sub.organizationId,
    sentAt: new Date().toISOString(),
    message: "Arconique webhook test fire",
  };

  const inserted = await db
    .insert(webhookDeliveryLog)
    .values({
      webhookSubscriptionId: sub.id,
      eventType: "test.ping",
      eventId: crypto.randomUUID(),
      eventPayload: payload as never,
      status: "pending",
    })
    .returning({ id: webhookDeliveryLog.id });

  const deliveryId = inserted[0].id;
  const result = await dispatchWebhookDelivery({ deliveryId });
  return { ok: true as const, deliveryId, result };
}

"use server";
import "server-only";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { webhookSubscriptions } from "@/lib/db/schema/saas";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { generateSigningSecret } from "./webhook-helpers";
import { sealSigningSecret } from "./signing-secret-crypto";
import { testFireWebhookForOrg } from "./webhook-core";
import { isObviouslyPrivateUrl } from "@/lib/net/safe-url";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * SEC-5 (Stage 10.7 audit) — these "use server" exports are RPC endpoints.
 * They used to take organizationId / createdBy from the client and had no
 * auth: anyone could register a webhook on another org (and receive its
 * events), or rotate / disable / test-fire any subscription by id.
 * Now: staff only, org and author come from the session, every
 * mutation is scoped to the caller's org, and the signing secret is
 * sealed at rest (returned in plaintext exactly once).
 */

async function sessionScope() {
  const ctx = await requireInternalUser();
  const organizationId = await requireOrgId();
  return { organizationId, userId: ctx.appUser?.id ?? null };
}

const ownedBy = (subscriptionId: string, organizationId: string) =>
  and(
    eq(webhookSubscriptions.id, subscriptionId),
    eq(webhookSubscriptions.organizationId, organizationId),
  );

const subscribeSchema = z.object({
  webhookLabel: z.string().min(2).max(120),
  endpointUrl: z
    .string()
    .url()
    .refine(
      (u) => !isObviouslyPrivateUrl(u),
      "Endpoint must be a public address (private / loopback / metadata hosts are blocked)",
    ),
  subscribedEvents: z.array(z.string().min(1)).min(1),
  notes: z.string().max(500).optional(),
});

/**
 * Subscribe an endpoint to a set of events. Generates a fresh signing
 * secret — returned ONCE so the integrator can store it. The DB keeps it
 * sealed (AES-256-GCM) for HMAC signing of outbound deliveries.
 */
export async function subscribeWebhook(input: z.input<typeof subscribeSchema>) {
  return userFacing(async () => {
  const parsed = subscribeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message };
  }
  const db = getDb();
  if (!db) return { ok: false as const, error: "DB not configured" };
  const { organizationId, userId } = await sessionScope();

  const signingSecret = generateSigningSecret();
  const inserted = await db
    .insert(webhookSubscriptions)
    .values({
      organizationId,
      webhookLabel: parsed.data.webhookLabel,
      endpointUrl: parsed.data.endpointUrl,
      signingSecret: sealSigningSecret(signingSecret),
      subscribedEvents: parsed.data.subscribedEvents,
      createdBy: userId,
      notes: parsed.data.notes ?? null,
    })
    .returning({ id: webhookSubscriptions.id });
  return {
    ok: true as const,
    subscriptionId: inserted[0].id,
    signingSecret,
  };
});
}

export async function unsubscribeWebhook(args: {
  subscriptionId: string;
  reason?: string;
}) {
  return userFacing(async () => {
  const db = getDb();
  if (!db) return { ok: false as const, error: "DB not configured" };
  const { organizationId } = await sessionScope();
  const updated = await db
    .update(webhookSubscriptions)
    .set({
      isActive: false,
      autoDisabledAt: new Date(),
      lastFailureReason: args.reason ?? "manually unsubscribed",
    })
    .where(ownedBy(args.subscriptionId, organizationId))
    .returning({ id: webhookSubscriptions.id });
  if (updated.length === 0) return { ok: false as const, error: "Subscription not found" };
  return { ok: true as const };
});
}

export async function rotateSigningSecret(args: { subscriptionId: string }) {
  return userFacing(async () => {
  const db = getDb();
  if (!db) return { ok: false as const, error: "DB not configured" };
  const { organizationId } = await sessionScope();
  const next = generateSigningSecret();
  const updated = await db
    .update(webhookSubscriptions)
    .set({ signingSecret: sealSigningSecret(next), updatedAt: new Date() })
    .where(ownedBy(args.subscriptionId, organizationId))
    .returning({ id: webhookSubscriptions.id });
  if (updated.length === 0) return { ok: false as const, error: "Subscription not found" };
  return { ok: true as const, signingSecret: next };
});
}

/**
 * Fire a test event to one of the caller's subscriptions. Inserts a
 * delivery row with `event_type = "test.ping"` and immediately attempts
 * delivery (synchronous) so the UI can show the result.
 */
export async function testFireWebhook(args: { subscriptionId: string }) {
  return userFacing(async () => {
  const { organizationId } = await sessionScope();
  return testFireWebhookForOrg({ subscriptionId: args.subscriptionId, organizationId });
});
}

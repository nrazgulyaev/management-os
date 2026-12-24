import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  directBookingDepositEvents,
  directBookingDeposits,
  paymentProviderAccounts,
  paymentWebhookEvents,
  type DirectBookingDeposit,
  type DirectBookingDepositEvent,
  type PaymentProviderAccount,
  type PaymentWebhookEvent,
} from "@/lib/db/schema/payments";
import { directBookingHolds, directBookingRequests } from "@/lib/db/schema/direct-booking";
import {
  buildDepositCode,
  calculateDepositAmount,
  DEFAULT_DEPOSIT_POLICY,
  type DepositPolicy,
  type DepositStatus,
} from "./deposits-pure";
import {
  depositEventOwnedByOrg,
  depositOwnedByOrg,
  providerAccountUsableByOrg,
} from "./org-scope";
import { selectPaymentProvider } from "@/features/payments/provider-selector";
import type { ProviderKey } from "@/features/payments/provider-types";

// =============================================================================
// Reads
// =============================================================================

export async function getDepositById(
  id: string,
  /**
   * TENANCY: every tenant caller passes it, so a deposit of another company
   * returns null. Only internal chains that already hold a verified id omit it.
   */
  organizationId?: string,
): Promise<DirectBookingDeposit | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select()
    .from(directBookingDeposits)
    .where(
      organizationId
        ? and(
            eq(directBookingDeposits.id, id),
            depositOwnedByOrg(organizationId),
          )
        : eq(directBookingDeposits.id, id),
    )
    .limit(1);
  return row ?? null;
}

export async function getDepositForRequest(
  requestId: string,
  /**
   * TENANCY: when provided, a deposit whose org differs from the caller is
   * not returned (defence-in-depth for callers whose parent request id may
   * not be org-verified upstream).
   */
  organizationId?: string,
): Promise<DirectBookingDeposit | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select()
    .from(directBookingDeposits)
    .where(
      organizationId
        ? and(
            eq(directBookingDeposits.requestId, requestId),
            depositOwnedByOrg(organizationId),
          )
        : eq(directBookingDeposits.requestId, requestId),
    )
    .orderBy(desc(directBookingDeposits.createdAt))
    .limit(1);
  return row ?? null;
}

export async function getDepositForHold(
  holdId: string,
): Promise<DirectBookingDeposit | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select()
    .from(directBookingDeposits)
    .where(eq(directBookingDeposits.holdId, holdId))
    .orderBy(desc(directBookingDeposits.createdAt))
    .limit(1);
  return row ?? null;
}

export interface DepositRow {
  deposit: DirectBookingDeposit;
  requestCode: string | null;
  holdCode: string | null;
  /** Given back to the guest and confirmed; in the deposit's currency. */
  returnedMinor: bigint;
}

/** Confirmed refunds of the payment that counts for the stay (not of a second one). */
const returnedSql = sql`coalesce((select sum(r.amount_minor) from payment_refunds r
  where r.deposit_id = ${directBookingDeposits}.id and r.organization_id = ${directBookingDeposits}.organization_id
    and r.status = 'succeeded' and r.payment_intent_id is not distinct from ${directBookingDeposits}.payment_intent_id), 0)`;

export async function listDirectBookingDeposits(opts: {
  status?: DepositStatus;
  limit?: number;
  /** TENANCY: required. Page passes requireOrgId(). */
  organizationId: string;
}): Promise<DepositRow[]> {
  const db = getDb();
  if (!db) return [];
  const filters = [depositOwnedByOrg(opts.organizationId)];
  if (opts.status)
    filters.push(eq(directBookingDeposits.status, opts.status));
  const rows = await db
    .select({
      deposit: directBookingDeposits,
      requestCode: directBookingRequests.requestCode,
      holdCode: directBookingHolds.holdCode,
      returned: sql<string>`${returnedSql}::text`,
    })
    .from(directBookingDeposits)
    .leftJoin(
      directBookingRequests,
      eq(directBookingRequests.id, directBookingDeposits.requestId),
    )
    .leftJoin(
      directBookingHolds,
      eq(directBookingHolds.id, directBookingDeposits.holdId),
    )
    .where(and(...filters))
    .orderBy(desc(directBookingDeposits.createdAt))
    .limit(opts.limit ?? 200);
  return rows.map((r) => ({
    deposit: r.deposit,
    requestCode: r.requestCode ?? null,
    holdCode: r.holdCode ?? null,
    returnedMinor: BigInt(r.returned),
  }));
}

export async function listDepositEvents(
  depositId: string,
  limit = 100,
  /**
   * TENANCY: when provided, a foreign deposit's timeline never loads.
   * The [id] page passes requireOrgId().
   */
  organizationId?: string,
): Promise<DirectBookingDepositEvent[]> {
  const db = getDb();
  if (!db) return [];
  return db
    .select()
    .from(directBookingDepositEvents)
    .where(
      organizationId
        ? and(
            eq(directBookingDepositEvents.depositId, depositId),
            depositEventOwnedByOrg(organizationId),
          )
        : eq(directBookingDepositEvents.depositId, depositId),
    )
    .orderBy(desc(directBookingDepositEvents.createdAt))
    .limit(limit);
}

export async function listPaymentProviderAccounts(
  /** TENANCY: required. PSP creds are sensitive. */
  organizationId: string,
): Promise<PaymentProviderAccount[]> {
  const db = getDb();
  if (!db) return [];
  return db
    .select()
    .from(paymentProviderAccounts)
    .where(providerAccountUsableByOrg(organizationId))
    .orderBy(paymentProviderAccounts.providerKey);
}

export async function getActiveProviderAccount(
  providerKey: ProviderKey,
  /**
   * TENANCY: a deposit can never attach to another org's PSP account. Null
   * (a deposit nobody owns) matches the platform manual stub only.
   */
  organizationId: string | null,
): Promise<PaymentProviderAccount | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select()
    .from(paymentProviderAccounts)
    .where(
      and(
        eq(paymentProviderAccounts.providerKey, providerKey),
        eq(paymentProviderAccounts.status, "active"),
        organizationId
          ? providerAccountUsableByOrg(organizationId)
          : and(
              isNull(paymentProviderAccounts.organizationId),
              eq(paymentProviderAccounts.providerKey, "manual_stub"),
            ),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listPaymentWebhookEvents(opts: {
  limit?: number;
  /** TENANCY: required. An event with no org is a platform (billing) event. */
  organizationId: string;
}): Promise<PaymentWebhookEvent[]> {
  const db = getDb();
  if (!db) return [];
  return db
    .select()
    .from(paymentWebhookEvents)
    .where(eq(paymentWebhookEvents.organizationId, opts.organizationId))
    .orderBy(desc(paymentWebhookEvents.createdAt))
    .limit(opts.limit ?? 200);
}

// =============================================================================
// Writes — small primitives reused by actions + public API
// =============================================================================

export async function appendDepositEvent(args: {
  depositId: string;
  eventType: string;
  actorType: "guest" | "internal" | "system" | "provider";
  actorUserId?: string | null;
  message?: string | null;
  metadataJson?: Record<string, unknown> | null;
  /** Org of the parent deposit; resolved from the deposit row when omitted. */
  organizationId?: string | null;
}): Promise<void> {
  const db = getDb();
  if (!db) return;
  // TENANCY-FINANCE-DOCS — child event copies the parent deposit's org.
  let organizationId = args.organizationId ?? null;
  if (!organizationId) {
    const parent = await getDepositById(args.depositId);
    organizationId = parent?.organizationId ?? null;
  }
  await db.insert(directBookingDepositEvents).values({
    organizationId,
    depositId: args.depositId,
    eventType: args.eventType,
    actorType: args.actorType,
    actorUserId: args.actorUserId ?? null,
    message: args.message ?? null,
    metadataJson: args.metadataJson ?? null,
  });
}

export async function patchDepositStatus(
  id: string,
  status: DepositStatus,
  patch?: Partial<DirectBookingDeposit>,
): Promise<DirectBookingDeposit | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .update(directBookingDeposits)
    .set({ status, updatedAt: new Date(), ...(patch ?? {}) })
    .where(eq(directBookingDeposits.id, id))
    .returning();
  return row ?? null;
}

// =============================================================================
// Ensure deposit — called from submit + approve flows
// =============================================================================

export interface EnsureDepositInput {
  holdId: string;
  requestId: string;
  totalMinor: bigint;
  currency: string;
  holdToken?: string;
  policy?: DepositPolicy;
  providerKey?: ProviderKey;
  createdBy?: string | null;
}

export interface EnsureDepositResult {
  deposit: DirectBookingDeposit;
  isNew: boolean;
}

/**
 * Idempotently create a deposit for a (hold, request) pair. If an
 * active deposit already exists, returns it. Otherwise computes the
 * amount, asks the provider for a session, and persists.
 */
export async function ensureDepositForRequest(
  input: EnsureDepositInput,
): Promise<EnsureDepositResult | null> {
  const db = getDb();
  if (!db) return null;
  const existing = await getDepositForRequest(input.requestId);
  if (existing && existing.status !== "cancelled" && existing.status !== "failed") {
    return { deposit: existing, isNew: false };
  }
  const policy = input.policy ?? DEFAULT_DEPOSIT_POLICY;
  const amount = calculateDepositAmount(input.totalMinor, policy);
  const providerKey: ProviderKey = input.providerKey ?? "manual_stub";

  // TENANCY-FINANCE-DOCS — copy the parent request's org onto the deposit
  // (guest/public flow has no operator session; the request row is the anchor).
  const [parentRequest] = await db
    .select({ organizationId: directBookingRequests.organizationId })
    .from(directBookingRequests)
    .where(eq(directBookingRequests.id, input.requestId))
    .limit(1);
  const organizationId = parentRequest?.organizationId ?? null;

  // TENANCY: a deposit can only attach to its own org's active PSP account.
  const providerAccount = await getActiveProviderAccount(
    providerKey,
    organizationId,
  );
  const code = await pickUniqueDepositCode(db);

  // Create the deposit row first so the provider has a stable id.
  const [inserted] = await db
    .insert(directBookingDeposits)
    .values({
      organizationId,
      holdId: input.holdId,
      requestId: input.requestId,
      providerAccountId: providerAccount?.id ?? null,
      depositCode: code,
      providerKey,
      amountMinor: amount,
      currency: input.currency,
      status: "pending",
      createdBy: input.createdBy ?? null,
    })
    .returning();
  if (!inserted) return null;

  const provider = selectPaymentProvider(providerKey);
  let session;
  try {
    session = await provider.createSession({
      depositId: inserted.id,
      amountMinor: amount,
      currency: input.currency,
      returnUrl: input.holdToken
        ? `/book/hold/${input.holdToken}/payment`
        : `/book/hold/`,
      metadata: input.holdToken
        ? { holdToken: input.holdToken }
        : undefined,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "session_failed";
    await patchDepositStatus(inserted.id, "failed", {
      failedAt: new Date(),
    });
    await appendDepositEvent({
      depositId: inserted.id,
      eventType: "provider_failed",
      actorType: "system",
      message,
    });
    return null;
  }

  const updated = await patchDepositStatus(inserted.id, "pending", {
    providerSessionId: session.sessionId,
    paymentUrl: session.paymentUrl,
    expiresAt: session.expiresAt,
  });
  await appendDepositEvent({
    depositId: inserted.id,
    eventType: "session_created",
    actorType: "system",
    message: "Provider session created",
    metadataJson: {
      providerKey,
      sessionId: session.sessionId,
      expiresAt: session.expiresAt?.toISOString() ?? null,
    },
  });
  return { deposit: updated ?? inserted, isNew: true };
}

async function pickUniqueDepositCode(
  db: NonNullable<ReturnType<typeof getDb>>,
): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < 10; i++) {
    const [{ count = 0 } = { count: 0 }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(directBookingDeposits)
      .where(
        sql`${directBookingDeposits.depositCode} LIKE ${"DEP-" + today.replaceAll("-", "") + "-%"}`,
      );
    const candidate = buildDepositCode(today, count + 1 + i);
    const [existing] = await db
      .select({ id: directBookingDeposits.id })
      .from(directBookingDeposits)
      .where(eq(directBookingDeposits.depositCode, candidate))
      .limit(1);
    if (!existing) return candidate;
  }
  return `DEP-${today.replaceAll("-", "")}-${Date.now().toString(36).toUpperCase()}`;
}

// =============================================================================
// Hub metrics
// =============================================================================

export interface DepositMetrics {
  pending: number;
  paid: number;
  manuallyMarkedPaid: number;
  failed: number;
  /** Received and not given back, in the currency with the most paid deposits. */
  totalCollectedMinor: bigint;
  currency: string | null;
  /** The same per currency: rupiah and dollars are never added together. */
  collected: { currency: string; minor: bigint }[];
}

export async function getDepositMetrics(
  /** TENANCY: required. */
  organizationId: string,
): Promise<DepositMetrics> {
  const db = getDb();
  if (!db) {
    return {
      pending: 0,
      paid: 0,
      manuallyMarkedPaid: 0,
      failed: 0,
      totalCollectedMinor: 0n,
      currency: null,
      collected: [],
    };
  }
  // Stage 9.I — one round-trip: counts and SUM in SQL, one row per currency.
  const rows = await db
    .select({
      currency: directBookingDeposits.currency,
      pending: sql<number>`COUNT(*) FILTER (WHERE ${directBookingDeposits.status} IN ('pending','draft','requires_action'))::int`,
      paid: sql<number>`COUNT(*) FILTER (WHERE ${directBookingDeposits.status} = 'paid')::int`,
      manuallyMarkedPaid: sql<number>`COUNT(*) FILTER (WHERE ${directBookingDeposits.status} = 'manually_marked_paid')::int`,
      failed: sql<number>`COUNT(*) FILTER (WHERE ${directBookingDeposits.status} IN ('failed','expired'))::int`,
      totalMinor: sql<string | null>`SUM(${directBookingDeposits.amountMinor} - ${returnedSql}) FILTER (WHERE ${directBookingDeposits.status} IN ('paid','manually_marked_paid'))::text`,
    })
    .from(directBookingDeposits)
    .where(depositOwnedByOrg(organizationId))
    .groupBy(directBookingDeposits.currency, directBookingDeposits.organizationId);

  const sum = (k: "pending" | "paid" | "manuallyMarkedPaid" | "failed") => rows.reduce((n, r) => n + r[k], 0);
  const byCurrency = new Map<string, { minor: bigint; n: number }>();
  for (const r of rows) {
    if (r.totalMinor === null) continue;
    const c = byCurrency.get(r.currency) ?? { minor: 0n, n: 0 };
    byCurrency.set(r.currency, { minor: c.minor + BigInt(r.totalMinor), n: c.n + r.paid + r.manuallyMarkedPaid });
  }
  const collected = [...byCurrency].sort((a, b) => b[1].n - a[1].n).map(([currency, c]) => ({ currency, minor: c.minor }));
  return {
    pending: sum("pending"),
    paid: sum("paid"),
    manuallyMarkedPaid: sum("manuallyMarkedPaid"),
    failed: sum("failed"),
    totalCollectedMinor: collected[0]?.minor ?? 0n,
    currency: collected[0]?.currency ?? null,
    collected,
  };
}

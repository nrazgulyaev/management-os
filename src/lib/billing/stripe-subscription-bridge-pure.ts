/**
 * Sprint 3c — Pure (no I/O, no server-only) helpers for the Stripe
 * subscription bridge. Exists separately from `stripe-subscription-
 * bridge.ts` so unit tests can import these decisions without
 * triggering the `server-only` module barrier.
 *
 * Mirror of the lifecycle-pure.ts / lifecycle.ts pattern.
 */

import { PRODUCT_SLUGS, type ProductSlug } from "@/lib/products";

const VALID_SLUGS = new Set<string>(PRODUCT_SLUGS);

/**
 * Parse a comma-separated `products_enabled` metadata string into a
 * validated `ProductSlug[]` array.
 *
 *   "mgmt,dev"  → ["mgmt", "dev"]
 *   "mgmt"      → ["mgmt"]
 *   "mgmt,bad"  → ["mgmt"]  (unknown values silently dropped)
 *   ""          → []
 *   undefined   → null      (signals "metadata absent")
 *
 * Returning `null` (vs `[]`) lets the caller distinguish "Stripe sent
 * us an empty list — apply it" from "Stripe didn't send the field —
 * leave org.products_enabled alone".
 */
export function parseProductsEnabledMetadata(
  raw: unknown,
): ProductSlug[] | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "") return [];
  return trimmed
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => VALID_SLUGS.has(s))
    .map((s) => s as ProductSlug);
}

// ---------------------------------------------------------------------------
// Wave 7 — Stripe invoice payload → our billing_invoices row (pure parsing)
// ---------------------------------------------------------------------------

export interface ParsedStripeInvoice {
  stripeInvoiceId: string;
  number: string | null;
  status: string;
  currency: string;
  amountDueMinor: bigint;
  amountPaidMinor: bigint;
  attemptCount: number;
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  invoiceCreatedAt: Date | null;
  paidAt: Date | null;
}

const asStr = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 ? v : null;
const asUnixDate = (v: unknown): Date | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? new Date(v * 1000) : null;
const asMinor = (v: unknown): bigint =>
  typeof v === "number" && Number.isFinite(v) ? BigInt(Math.trunc(v)) : 0n;

/** Returns null when the payload has no usable invoice id. */
export function parseStripeInvoice(obj: Record<string, unknown>): ParsedStripeInvoice | null {
  const id = asStr(obj.id);
  if (!id) return null;
  // Stripe puts the billed period on the first line item (the top-level
  // period_start/end of an invoice is the usage window, not the service one).
  const lines = (obj.lines as { data?: unknown } | undefined)?.data;
  const line0 = Array.isArray(lines) && lines[0] && typeof lines[0] === "object"
    ? (lines[0] as { period?: { start?: unknown; end?: unknown } })
    : null;
  const transitions = (obj.status_transitions ?? {}) as { paid_at?: unknown };
  return {
    stripeInvoiceId: id,
    number: asStr(obj.number),
    status: asStr(obj.status) ?? "open",
    currency: (asStr(obj.currency) ?? "usd").toLowerCase(),
    amountDueMinor: asMinor(obj.amount_due),
    amountPaidMinor: asMinor(obj.amount_paid),
    attemptCount: typeof obj.attempt_count === "number" ? obj.attempt_count : 0,
    hostedInvoiceUrl: asStr(obj.hosted_invoice_url),
    invoicePdfUrl: asStr(obj.invoice_pdf),
    periodStart: asUnixDate(line0?.period?.start) ?? asUnixDate(obj.period_start),
    periodEnd: asUnixDate(line0?.period?.end) ?? asUnixDate(obj.period_end),
    invoiceCreatedAt: asUnixDate(obj.created),
    paidAt: asUnixDate(transitions.paid_at),
  };
}

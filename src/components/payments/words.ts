import type { Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";

export const PROVIDER: Record<string, string> = { xendit: "Xendit", stripe: "Stripe", wise_payments: "Wise", paypal: "PayPal", manual: "By hand" };
export const provider = (key: string) => PROVIDER[key] ?? String(humanize(key));

export const ACCOUNT_STATE: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Works", tone: "ok" },
  error: { label: "Does not answer", tone: "danger" },
  pending: { label: "Not checked", tone: "warn" },
  connecting: { label: "Connecting", tone: "warn" },
  paused: { label: "Paused", tone: "warn" },
  dry_run: { label: "Only a test", tone: "warn" },
  archived: { label: "Disconnected", tone: "quiet" },
};

export const EVENT_STATE: Record<string, { label: string; tone: Tone }> = {
  received: { label: "Being read", tone: "warn" },
  processed: { label: "Done", tone: "ok" },
  ignored: { label: "Nothing to do", tone: "quiet" },
  failed: { label: "Did not work", tone: "danger" },
};

/** "invoice.paid" from Xendit or "charge.refunded" from Stripe, in our words. */
export function whatHappened(type: string): string {
  const t = type.toLowerCase();
  if (/refund/.test(t)) return "Money given back";
  if (/dispute|chargeback/.test(t)) return "The payer asks the bank for the money back";
  if (/fail|declin/.test(t)) return "The payment did not go through";
  if (/expire/.test(t)) return "The payment link ran out";
  if (/paid|succeed|settled|completed|captured/.test(t)) return "Paid";
  if (/pending|created|requires/.test(t)) return "Waiting for the payer";
  return String(humanize(type));
}

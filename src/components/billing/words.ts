import type { Tone } from "@/components/dashboard/work-page";
import type { InvoiceRow } from "@/features/billing/billing-overview";

export const STATUS: Record<string, { label: string; tone: Tone }> = {
  trial: { label: "Trial", tone: "ok" },
  active: { label: "Works", tone: "ok" },
  grace: { label: "Not paid", tone: "danger" },
  suspended: { label: "Stopped", tone: "danger" },
  cancelling: { label: "Ends soon", tone: "warn" },
  cancelled: { label: "Ended", tone: "danger" },
  archived: { label: "Ended", tone: "quiet" },
  purged: { label: "Ended", tone: "quiet" },
};
export const PLAN: Record<string, string> = { internal: "Our own", trial: "Trial", basic: "Starter", standard: "Pro", pro: "Scale", enterprise: "Enterprise" };

export function invoiceState(i: InvoiceRow): { label: string; tone: Tone } {
  if (i.status === "paid") return { label: "Paid", tone: "ok" };
  if (i.status === "void") return { label: "Cancelled", tone: "quiet" };
  if (i.status === "uncollectible") return { label: "Not paid", tone: "danger" };
  return { label: "To pay", tone: "warn" };
}

/** The money of a direct booking in plain words. No database. */

export type Tone = "ok" | "warn" | "danger" | "info" | "soft";

export type AttentionReason = "dates_taken" | "not_bookable" | "paid_twice";

export const ATTENTION_HELP: Record<AttentionReason, { title: string; whatToDo: string }> = {
  dates_taken: {
    title: "Paid, but the nights are taken",
    whatToDo: "No booking was made. Talk to the guest: offer another villa and book it by hand, or return the money.",
  },
  not_bookable: {
    title: "Paid for a stay that was cancelled or declined",
    whatToDo: "No booking was made. Talk to the guest: book the stay by hand, or return the money.",
  },
  paid_twice: {
    title: "The guest paid twice",
    whatToDo: "Return the second payment. The stay itself stays paid.",
  },
};

export function moneyState(d: { status: string; attention: string | null; returnedMinor: bigint }): { label: string; tone: Tone } {
  if (d.attention && d.attention in ATTENTION_HELP) return { label: "Needs a person", tone: "danger" };
  switch (d.status) {
    case "paid":
      return d.returnedMinor > 0n ? { label: "Paid, partly returned", tone: "warn" } : { label: "Paid online", tone: "ok" };
    case "manually_marked_paid":
      return d.returnedMinor > 0n ? { label: "Paid, partly returned", tone: "warn" } : { label: "Marked paid by the team", tone: "ok" };
    case "refunded":
      return { label: "Returned to the guest", tone: "soft" };
    case "failed":
      return { label: "Payment failed", tone: "danger" };
    case "expired":
      return { label: "Not paid in time", tone: "warn" };
    case "cancelled":
      return { label: "Payment cancelled", tone: "soft" };
    default:
      return { label: "Not paid yet", tone: "info" };
  }
}

export const REFUND_STATE: Record<string, { label: string; tone: Tone; help: string }> = {
  sending: { label: "Sending", tone: "warn", help: "The provider has not answered yet. Asking again cannot return the money twice." },
  processing: { label: "Processing", tone: "info", help: "The provider accepted it. It is not done until the provider confirms." },
  by_hand: { label: "To send by hand", tone: "warn", help: "Send the money to the guest yourself, then record it here." },
  succeeded: { label: "Returned", tone: "ok", help: "" },
  failed: { label: "Not sent", tone: "soft", help: "" },
};

export function methodName(method: string | null, channel: string | null, provider: string): string {
  const parts = [method, channel].filter(Boolean).map((s) => s!.replace(/_/g, " ").toLowerCase());
  if (parts.length) return parts.join(" · ");
  return provider === "xendit" ? "online payment" : "recorded by the team";
}

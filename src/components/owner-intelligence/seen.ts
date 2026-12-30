import type { Tone } from "@/components/dashboard/work-page";
import type { OwnerBookingPublicStatus, OwnerBookingSourceType } from "@/features/owner-bookings/calendar-pure";
import type { OwnerBookingSummaryRow } from "@/features/owner-bookings/services";
import { formatWholeMoney } from "@/lib/money";

/** A booking the way its owner sees it. */
export const SEEN: Record<OwnerBookingPublicStatus, { tone: Tone; words: string }> = {
  inquiry: { tone: "quiet", words: "Question" },
  under_review: { tone: "warn", words: "Being checked" },
  deposit_pending: { tone: "warn", words: "Waits for the deposit" },
  confirmed: { tone: "ok", words: "Confirmed" },
  in_house: { tone: "ok", words: "Guest is here" },
  completed: { tone: "quiet", words: "Finished" },
  cancelled: { tone: "quiet", words: "Cancelled" },
  expired: { tone: "quiet", words: "Did not happen" },
  blocked: { tone: "quiet", words: "Closed" },
  maintenance: { tone: "warn", words: "Repairs" },
  owner_stay: { tone: "ok", words: "Owner's stay" },
};

const FROM: Partial<Record<OwnerBookingSourceType, string>> = {
  direct_booking: "Direct booking",
  ota_airbnb: "Airbnb",
  ota_booking_com: "Booking.com",
  ota_vrbo: "Vrbo",
  owner_stay: "Owner's own stay",
  maintenance_block: "Repairs",
  internal_hold: "Held by us",
  service_related: "Guest service",
};
export const sourceName = (s: Pick<OwnerBookingSummaryRow, "sourceType" | "channelLabel">) => FROM[s.sourceType] ?? s.channelLabel ?? "Added by hand";
/** Bookings carry a platform icon, the rest do not. */
export const fromPlatform = (s: Pick<OwnerBookingSummaryRow, "sourceType">) => !["owner_stay", "maintenance_block", "internal_hold", "service_related"].includes(s.sourceType);

/** The sum an owner reads: what finance has counted, the price of the stay before that. */
export function seenSum(s: OwnerBookingSummaryRow): { value: string; note: string } | null {
  if (!s.currency) return null;
  if (s.revenuePosted && s.ownerRevenueMinor !== null) return { value: formatWholeMoney(Number(s.ownerRevenueMinor), s.currency), note: "counted in finance" };
  if (s.totalAmountMinor !== null) return { value: formatWholeMoney(Number(s.totalAmountMinor), s.currency), note: "not counted yet" };
  return null;
}

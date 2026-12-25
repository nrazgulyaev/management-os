import type { ListingBed } from "@/lib/db/schema/channel-delivery";

/** The listing card as people read it. Pure: used by the form, the checklist and the copy view. */

export interface ListingCardValues {
  title: string | null;
  summary: string | null;
  description: string | null;
  amenities: string[];
  maxGuests: number | null;
  beds: ListingBed[];
  houseRules: string | null;
  checkInFrom: string | null;
  checkOutUntil: string | null;
  cancellationPolicy: string | null;
  freeCancelDays: number | null;
  driverAddress: string | null;
}

/** What a card must have before the villa is sold. */
export function missingEssentials(card: Pick<ListingCardValues, "title" | "description" | "maxGuests"> | null, photos: number): string[] {
  const out: string[] = [];
  if (!card?.title?.trim()) out.push("title");
  if (!card?.description?.trim()) out.push("description");
  if (!card?.maxGuests) out.push("number of guests");
  if (photos === 0) out.push("at least one photo");
  return out;
}

export interface CopyField {
  key: string;
  label: string;
  /** Empty = not filled in on our side. */
  value: string;
  /** What we know the platform shows. Null = we don't know; the person looks there. */
  platform: string | null;
  state: "same" | "differs" | "unknown" | "empty";
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");

/**
 * The card field by field beside one platform. The platform has only told us the
 * title of its listing, so nothing else is ever compared.
 */
export function copyFields(card: ListingCardValues | null, platformTitle: string | null): CopyField[] {
  const fields: Array<[string, string, string]> = [
    ["title", "Title", card?.title ?? ""],
    ["summary", "Summary", card?.summary ?? ""],
    ["description", "Description", card?.description ?? ""],
    ["amenities", "Amenities", (card?.amenities ?? []).join("\n")],
    ["maxGuests", "Guests", card?.maxGuests ? String(card.maxGuests) : ""],
    ["beds", "Beds", (card?.beds ?? []).map((b) => `${b.room}: ${b.count} × ${b.type}`).join("\n")],
    ["houseRules", "House rules", card?.houseRules ?? ""],
    ["checkInFrom", "Check-in from", hhmm(card?.checkInFrom ?? null)],
    ["checkOutUntil", "Check-out until", hhmm(card?.checkOutUntil ?? null)],
    ["cancellationPolicy", "Cancellation policy", card?.cancellationPolicy ?? ""],
  ];
  return fields.map(([key, label, value]) => {
    const platform = key === "title" && platformTitle ? platformTitle : null;
    const state = !value.trim() ? "empty" : platform === null ? "unknown" : platform.trim() === value.trim() ? "same" : "differs";
    return { key, label, value, platform, state };
  });
}

/** Where each platform's own settings are. */
export const PLATFORM_CABINETS: Record<string, string> = {
  airbnb: "https://www.airbnb.com/hosting/listings",
  booking_com: "https://admin.booking.com/",
  agoda: "https://ycs.agoda.com/",
  expedia: "https://apps.expediapartnercentral.com/",
  hotels_com: "https://apps.expediapartnercentral.com/",
  trip_com: "https://ebooking.trip.com/",
  vrbo: "https://www.vrbo.com/",
};

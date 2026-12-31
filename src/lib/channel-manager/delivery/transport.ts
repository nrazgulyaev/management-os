import type { ChannelName } from "@/lib/db/schema/channel-manager";
import type { ChannelReservationData } from "../types";

/**
 * ChannelTransport: the one way out to booking platforms.
 *
 * Arconique decides what to send and when; a transport only delivers. The first
 * one is Channex; a second one (NextPax) or a direct platform connection fits the
 * same shape. What differs between them stays behind the interface:
 *   - ids are opaque strings, amounts are bigint minor units with two decimals,
 *     nights are ISO dates, ranges are half-open [from, to);
 *   - a transport without a change feed (webhooks only) puts deliveries in its own
 *     store and serves them from `fetchReservationChanges`; `acknowledge` may do
 *     nothing;
 *   - a transport that maps listings on its side returns them already mapped.
 */

export type SalesChannel = Exclude<ChannelName, "direct">;

export interface ChannelCapabilities {
  availability: boolean;
  rates: boolean;
  messages: boolean;
  reviews: boolean;
  content: boolean;
  /** How a person connects it: sign in at the platform, or type the property id. */
  connect: "sign_in" | "property_id";
}

export interface ListingRef {
  propertyId: string;
  roomTypeId: string;
}

export interface NightRange {
  from: string;
  /** Not included. */
  to: string;
}

export interface AvailabilityRange extends NightRange {
  units: number;
}

export interface RateNight {
  /** Null = no price known: the range is only closed or opened, no price is sent. */
  priceMinor: bigint | null;
  /** For a guest arriving on the date. */
  minStay: number;
  closed: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
}

export interface RateRange extends NightRange, RateNight {
  ratePlanId: string;
}

/** `failed`: try again later. `rejected`: the same data will be refused again. */
export type SendResult =
  | { ok: true; taskIds: string[]; rejected: RejectedItem[] }
  | { ok: false; kind: "failed" | "rejected" | "unauthorized"; code: string; message: string; retryAfterMs?: number };

export interface RejectedItem {
  from: string | null;
  to: string | null;
  ratePlanId: string | null;
  reason: string;
}

export interface VillaListingInput {
  title: string;
  currency: string;
  timezone: string;
  country: string;
  city?: string;
  address?: string;
  latitude?: string;
  longitude?: string;
  email?: string;
  maxGuests: number;
  /** For a type of identical villas: how many there are, and what the type is called. */
  units?: number;
  roomTitle?: string;
  /** Another type of the same complex is there already: this one is added next to it. */
  propertyId?: string;
}

/** One room of a booking: a guest can take several villas of a type, or of two types, at once. */
export interface BookedRoom {
  roomTypeId: string | null;
  /** Null = the dates, the money or the guests of the whole booking. */
  from: string | null;
  to: string | null;
  amountMinor: bigint | null;
  adults: number | null;
  children: number | null;
}

/** A change of one booking as the platform reported it. */
export interface ReservationChange {
  revisionId: string;
  bookingId: string;
  propertyId: string | null;
  channel: SalesChannel | null;
  channelLabel: string;
  revisedAt: Date;
  payload: Record<string, unknown>;
}

export interface PlatformListing {
  id: string;
  title: string;
  /** Rate codes the platform wants back when mapping. */
  rates: Array<{ id: string; title: string; settings: Record<string, unknown> }>;
}

export interface ConnectionState {
  channelId: string;
  active: boolean;
  /** What still stops it from working, in the platform's words. */
  issues: string[];
  /** Price lists of ours that the platform account is linked to. */
  ratePlanIds: string[];
}

/** A guest's conversation on a platform. */
export interface PlatformThread {
  threadId: string;
  propertyId: string | null;
  /** The transport's own booking id, the one of ReservationChange. Null for a question before booking. */
  bookingId: string | null;
  channel: SalesChannel | null;
  guestName: string | null;
  /** Changes whenever there is something new to read. */
  state: string;
}

export interface PlatformMessage {
  messageId: string;
  /** property: written by us, here or in the platform's own app. */
  from: "guest" | "property" | "platform";
  text: string;
  attachments: number;
  at: Date;
}

export interface PlatformReview {
  reviewId: string;
  propertyId: string | null;
  channel: SalesChannel | null;
  reservationCode: string | null;
  guestName: string | null;
  /** Out of ten. */
  score: number | null;
  scores: Array<{ category: string; score: number }>;
  text: string | null;
  reply: string | null;
  /** Shown to nobody yet: Airbnb waits for the host's own review of the guest. */
  hidden: boolean;
  receivedAt: Date;
}

export interface Page<T> {
  items: T[];
  more: boolean;
}

export interface ChannelTransport {
  readonly provider: string;
  capabilities(channel: SalesChannel): ChannelCapabilities;

  /** Also tells which group of the account new listings go to. */
  checkConnection(): Promise<{ ok: true; groupId: string | null } | { ok: false; message: string }>;

  // Our side of the mapping: one listing per villa or per type of villas, one rate plan per channel.
  createListing(villa: VillaListingInput): Promise<ListingRef>;
  /** How many villas a type has now. Safe to repeat. */
  resizeListing(listing: ListingRef, units: number): Promise<void>;
  createRatePlan(input: {
    listing: ListingRef;
    title: string;
    currency: string;
    maxGuests: number;
    priceMinor: bigint;
  }): Promise<string>;

  // The platform's side.
  signInLink(input: { channel: SalesChannel; listing: ListingRef; returnUrl: string; failureUrl: string; state: string }): Promise<string>;
  connectByPropertyId(input: { channel: SalesChannel; listing: ListingRef; platformPropertyId: string; title: string }): Promise<
    { ok: true; listings: PlatformListing[] } | { ok: false; message: string }
  >;
  listListings(input: { channel: SalesChannel; channelId: string }): Promise<PlatformListing[]>;
  /** Returns the connection id: some platforms are only created once they are mapped. */
  mapListing(input: {
    channel: SalesChannel;
    channelId: string | null;
    listing: ListingRef;
    ratePlanId: string;
    platformPropertyId: string;
    platformListing: PlatformListing;
    platformRateId: string | null;
    title: string;
  }): Promise<string>;
  activate(channelId: string): Promise<ConnectionState>;
  deactivate(channelId: string): Promise<void>;
  /** Ask for bookings made before the connection. They arrive through the change feed. */
  importFutureReservations(channel: SalesChannel, channelId: string): Promise<boolean>;
  /** What the listing has on the platform today, where the platform tells. */
  currentTerms(channel: SalesChannel, channelId: string, listingId: string): Promise<{ priceMinor: bigint | null; currency: string | null; minStay: number | null } | null>;
  connectionState(channelId: string): Promise<ConnectionState>;

  pushAvailability(listing: ListingRef, ranges: AvailabilityRange[]): Promise<SendResult>;
  pushRates(listing: ListingRef, ranges: RateRange[]): Promise<SendResult>;
  /** What the platform side has now, for the comparison and the daily check. */
  readAvailability(listing: ListingRef, range: NightRange): Promise<Map<string, number>>;
  readRates(
    listing: ListingRef,
    range: NightRange,
  ): Promise<Map<string, Map<string, { priceMinor: bigint | null; minStay: number; closed: boolean }>>>;

  fetchReservationChanges(): Promise<ReservationChange[]>;
  /** Pure: a stored payload in our terms. Throws when it cannot be read. */
  readReservation(payload: Record<string, unknown>): ChannelReservationData;
  /** Pure: what the booking consists of. Empty when the platform does not say. */
  readRooms(payload: Record<string, unknown>): BookedRoom[];
  acknowledge(revisionId: string): Promise<void>;

  /** Messages and reviews of one listing. The service may charge for them, so a person decides. */
  turnOnMessages(listing: ListingRef): Promise<void>;
  /** Pages start at 1, newest conversations first. */
  listThreads(page: number): Promise<Page<PlatformThread>>;
  listMessages(threadId: string): Promise<PlatformMessage[]>;
  /** Returns the message id on their side. Not safe to repeat blindly: check `listMessages` first. */
  sendMessage(threadId: string, text: string): Promise<string | null>;
  listReviews(page: number): Promise<Page<PlatformReview>>;
  replyToReview(reviewId: string, text: string): Promise<void>;
  registerWebhook(input: { url: string; secret: string }): Promise<string>;
}

/** A request the transport could not complete. The message is safe to log and show. */
export class TransportError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly kind: "failed" | "rejected" | "unauthorized" = "failed",
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "TransportError";
  }
}

/** For logs and stored errors. A failed query's own message repeats its values, guest details included. */
export function safeErrorText(err: unknown): string {
  if (!(err instanceof Error)) return "Unknown error";
  if ("query" in err || "params" in err) return err.cause instanceof Error ? err.cause.message : "A database query failed.";
  return err.message;
}

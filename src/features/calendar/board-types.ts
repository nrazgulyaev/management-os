/** Shapes of the working calendar, shared by the server and the browser. Pure. */

import type { ReadyDot } from "@/features/readiness/lifecycle";
import type { PoolNights } from "@/features/sales-types/pool-count";

export const FLAG = {
  /** Closed for sale by hand. */
  closed: 1,
  noArrival: 2,
  noDeparture: 4,
  typedPrice: 8,
  typedMinStay: 16,
  closedByRule: 32,
  /** Empty, but the villa cannot be cleaned in time for another guest. */
  cleaning: 64,
} as const;

export interface BoardVilla {
  id: string;
  code: string;
  name: string;
  projectId: string;
  project: string;
  bedrooms: number;
  /** Null = the villa has no price rules, so nothing can be sold or priced. */
  currency: string | null;
  /** Platforms that receive changes of this villa by themselves. */
  liveOn: string[];
  /** Is the villa ready right now. Null or absent = not tracked. */
  ready?: ReadyDot | null;
}

/** One entry per night of the requested window. */
export interface BoardNights {
  /** Minor units; null = no price. */
  price: Array<number | null>;
  minStay: number[];
  flags: number[];
  /** Index in `BoardData.reasons`. */
  why: number[];
}

export type StayKind = "booking" | "hold" | "owner_stay" | "block" | "conflict";

export interface BoardStay {
  id: string;
  kind: StayKind;
  villaId: string;
  from: string;
  to: string;
  label: string;
  /** booking: its status. block: its type. */
  status: string;
  channelKey: string | null;
  channelName: string | null;
  code?: string;
  /** Set when dates cannot be changed here; says why, in plain words. */
  locked?: string;
  /** Only the check-out may move (the guest is in the villa). */
  onlyCheckout?: boolean;
  /** Sold as a type of identical villas: which one, and may the system still change the villa by itself. */
  type?: { name: string; villaIds: string[]; pinned: boolean };
  /** A platform booking of a type: another villa of the type may be chosen, the dates belong to the platform. */
  onlyVilla?: boolean;
  /** A block a person made here, so it can be removed here. */
  removable?: boolean;
}

export interface BoardData {
  from: string;
  to: string;
  today: string;
  villas: BoardVilla[];
  nights: Record<string, BoardNights>;
  reasons: string[];
  stays: BoardStay[];
  /** Pools sold as one listing: how many of their villas are free each night. */
  pools: PoolNights[];
}

export const MAX_BOARD_DAYS = 120;
/** How far ahead the calendar scrolls. */
export const BOARD_HORIZON_DAYS = 400;

export interface NightChange {
  /** Leave a key out to keep what is there. Null removes what was typed. */
  price?: { set: number } | { percent: number } | null;
  minStay?: number | null;
  closed?: boolean;
  closedToArrival?: boolean;
  closedToDeparture?: boolean;
}

export interface NightsSelection {
  villaIds: string[];
  /** [from, to): `to` is the day after the last night. */
  from: string;
  to: string;
  /** ISO weekdays 1..7; empty = every day. */
  weekdays?: number[];
}

export interface NightsPreview {
  villas: number;
  nights: number;
  /** Nights that will really be different. */
  changed: number;
  /** Changed nights that already have a guest or a block. */
  taken: number;
  /** Villas whose platforms get the change. */
  sentToPlatforms: number;
  rows: Array<{ villaId: string; name: string; changed: number; before: string; after: string }>;
  warnings: string[];
  /** Proves on save that nobody changed the nights in between. */
  fingerprint: string;
}

export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface MovePlan {
  bookingId: string;
  label: string;
  currency: string;
  from: { villaId: string; villa: string; checkIn: string; checkOut: string; nights: number };
  to: { villaId: string; villa: string; checkIn: string; checkOut: string; nights: number };
  /** What the booking costs now. */
  totalMinor: number;
  /** The price was agreed on a platform and is not changed here. */
  priceFixed: boolean;
  /** By today's calendar prices; null when they cannot be compared. */
  priceOldDatesMinor: number | null;
  priceNewDatesMinor: number | null;
  suggestedTotalMinor: number | null;
  warnings: string[];
}

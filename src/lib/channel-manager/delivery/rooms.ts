import type { ChannelReservationData } from "../types";
import type { BookedRoom } from "./transport";

/**
 * A guest can take two villas of a type in one booking at the platform. Here every
 * villa has its own booking, so one booking of the platform becomes parts. Pure.
 */

export interface KnownPart {
  /** The number the part is stored under: "HM1", "HM1_2", … */
  id: string;
  connectionId: string;
  from: string;
  to: string;
}

export interface Part {
  connectionId: string;
  reservation: ChannelReservationData;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (d: string) => new Date(`${d}T00:00:00Z`);

/** The whole, cut so that the parts add up to it to the last unit. */
export function share(total: bigint, weights: bigint[]): bigint[] {
  const sum = weights.reduce((a, b) => a + b, 0n);
  const w = sum > 0n ? weights : weights.map(() => 1n);
  const all = sum > 0n ? sum : BigInt(w.length);
  let done = 0n;
  let given = 0n;
  return w.map((x) => {
    done += x;
    const upTo = (total * done) / all;
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

/**
 * Rooms come without a number that stays the same between changes, so a room is
 * recognised by its kind and dates. What is left over was cancelled.
 */
export function splitBooking(
  whole: ChannelReservationData,
  rooms: Array<BookedRoom & { connectionId: string }>,
  known: ReadonlyArray<KnownPart>,
): { parts: Part[]; dropped: KnownPart[] } {
  const code = whole.externalReservationId;
  const left = [...known];
  const take = (match: (k: KnownPart) => boolean): KnownPart | undefined => {
    const i = left.findIndex(match);
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const dated = rooms.map((r) => ({ ...r, from: r.from ?? iso(whole.checkIn), to: r.to ?? iso(whole.checkOut) }));
  const ids: Array<string | undefined> = dated.map((r) => take((k) => k.connectionId === r.connectionId && k.from === r.from && k.to === r.to)?.id);
  dated.forEach((r, i) => (ids[i] ??= take((k) => k.connectionId === r.connectionId)?.id));
  const used = new Set(known.map((k) => k.id));
  let n = 0;
  const fresh = (): string => {
    for (;;) {
      n++;
      const id = n === 1 ? code : `${code}_${n}`;
      if (!used.has(id)) return id;
    }
  };
  const weights = rooms.every((r) => r.amountMinor !== null && r.amountMinor >= 0n) ? rooms.map((r) => r.amountMinor!) : rooms.map(() => 1n);
  const money = share(whole.totalAmountMinor, weights);
  const fee = whole.commissionMinor === undefined ? null : share(whole.commissionMinor, weights);
  const parts = dated.map((r, i): Part => ({
    connectionId: r.connectionId,
    reservation: {
      ...whole,
      externalReservationId: ids[i] ?? fresh(),
      checkIn: utc(r.from),
      checkOut: utc(r.to),
      ...(rooms.length > 1 ? { adults: r.adults ?? whole.adults, children: r.children ?? whole.children } : {}),
      totalAmountMinor: money[i],
      ...(fee ? { commissionMinor: fee[i] } : {}),
    },
  }));
  return { parts, dropped: left };
}

export const isPartOf = (code: string, id: string): boolean => id === code || (id.startsWith(`${code}_`) && /^\d+$/.test(id.slice(code.length + 1)));

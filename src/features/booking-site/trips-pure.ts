/** Rules of a group trip that need no database. */

export const TRIP_LIMITS = { members: 30, villas: 12, comments: 500, name: 40, title: 80, comment: 1000 };

const DAY = 86_400_000;
const KEEP_DAYS = 180;
const KEEP_AFTER_STAY_DAYS = 30;

/** Kept for half a year, or a month past the stay when that is later. */
export function tripEndsAt(createdAt: Date, checkOut: string | null): Date {
  const byAge = createdAt.getTime() + KEEP_DAYS * DAY;
  const byStay = checkOut ? Date.parse(checkOut) + KEEP_AFTER_STAY_DAYS * DAY : 0;
  return new Date(Math.max(byAge, byStay));
}

/** Control and invisible direction characters let a name imitate someone else. */
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

const cut = (s: string, max: number) => [...s].slice(0, max).join("").trim();

/** One line: a person's name or a trip title. */
export const cleanLine = (v: unknown, max: number): string => (typeof v === "string" ? cut(v.replace(/\s+/g, " ").replace(HIDDEN, "").trim(), max) : "");

/** A comment keeps its line breaks, without a wall of empty lines. */
export const cleanComment = (v: unknown): string =>
  typeof v === "string" ? cut(v.replace(/\r\n?/g, "\n").replace(HIDDEN, "").replace(/\n{3,}/g, "\n\n").trim(), TRIP_LIMITS.comment) : "";

/** What each person pays, rounded up to a whole unit so the shares cover the total. */
export function perPerson(totalMinor: bigint, guests: number): bigint | null {
  if (guests < 2 || totalMinor <= 0n) return null;
  const share = BigInt(guests) * 100n;
  return ((totalMinor + share - 1n) / share) * 100n;
}

/** Most liked first; equal ones keep the order they were added in. */
export function byLikes<T extends { likes: number }>(list: T[]): T[] {
  return list.map((v, i) => ({ v, i })).sort((a, b) => b.v.likes - a.v.likes || a.i - b.i).map(({ v }) => v);
}

/** Purchases and villa equipment: the arithmetic, without the database. */

import type { PurchasePays, VillaSplit } from "@/lib/db/schema/inventory";

export type { PurchasePays, VillaSplit };

export const PAYS: Record<PurchasePays, { label: string; hint: string }> = {
  owner: { label: "Owners of these villas", hint: "Each owner pays for what their villa gets. It goes into their statement." },
  shared: { label: "All owners of the complex", hint: "For common areas. Shared between the owners as a service cost." },
  company: { label: "Our company", hint: "Lowers our own profit. Owners do not see it." },
  store: { label: "Nobody yet, goes to the store", hint: "The owner is billed when the thing is used in a villa." },
};
export const PAYS_KEYS = Object.keys(PAYS) as [PurchasePays, ...PurchasePays[]];

// ---------- What every villa must have ----------------------------------------

export type Per = "villa" | "bedroom" | "bathroom" | "guest";
export const PER: Record<Per, string> = { villa: "per villa", bedroom: "per bedroom", bathroom: "per bathroom", guest: "per guest" };
export const PER_KEYS = Object.keys(PER) as [Per, ...Per[]];

export interface VillaSize {
  bedrooms: number;
  bathrooms: number | null;
}

/** Two guests to a bedroom; a villa with no bathrooms on file has as many as bedrooms. */
export function needFor(villa: VillaSize, per: Per, quantity: number): number {
  const times = { villa: 1, bedroom: villa.bedrooms, bathroom: villa.bathrooms ?? villa.bedrooms, guest: villa.bedrooms * 2 }[per];
  return Math.ceil(times * quantity - 1e-9);
}

export interface EquipmentCell {
  villaId: string;
  itemId: string;
  need: number;
  /** In the villa now. */
  have: number;
  /** Asked for or ordered, not here yet. */
  coming: number;
}

export const missing = (c: Pick<EquipmentCell, "need" | "have">) => Math.max(0, c.need - c.have);
const toBuy = (c: EquipmentCell) => Math.max(0, c.need - c.have - c.coming);

/** Share of the needed things that are in place. Extra towels in one villa do not make up for a missing safe. */
export function equippedShare(cells: EquipmentCell[]): number {
  const need = cells.reduce((s, c) => s + c.need, 0);
  return need === 0 ? 1 : cells.reduce((s, c) => s + Math.min(c.need, Math.max(0, c.have)), 0) / need;
}

export interface StoreStock {
  locationId: string;
  itemId: string;
  quantity: number;
}

/** What to carry from the store to the villas now, villa by villa, while there is enough. */
export function planHandOut(cells: EquipmentCell[], store: StoreStock[]): { fromLocationId: string; villaId: string; itemId: string; quantity: number }[] {
  const left = store.map((s) => ({ ...s, quantity: Math.floor(s.quantity) }));
  const moves: { fromLocationId: string; villaId: string; itemId: string; quantity: number }[] = [];
  for (const c of cells) {
    let gap = missing(c);
    for (const s of left) {
      if (gap <= 0) break;
      if (s.itemId !== c.itemId || s.quantity <= 0) continue;
      const quantity = Math.min(gap, s.quantity);
      s.quantity -= quantity;
      gap -= quantity;
      moves.push({ fromLocationId: s.locationId, villaId: c.villaId, itemId: c.itemId, quantity });
    }
  }
  return moves;
}

/** What to buy: the gap that neither the store nor an open purchase covers. */
export function planPurchase(cells: EquipmentCell[], store: StoreStock[]): { itemId: string; quantity: number; split: VillaSplit }[] {
  const left = new Map<string, number>();
  for (const s of store) left.set(s.itemId, (left.get(s.itemId) ?? 0) + Math.floor(Math.max(0, s.quantity)));
  const lines = new Map<string, VillaSplit>();
  for (const c of cells) {
    let gap = toBuy(c);
    const inStore = Math.min(gap, left.get(c.itemId) ?? 0);
    left.set(c.itemId, (left.get(c.itemId) ?? 0) - inStore);
    gap -= inStore;
    if (gap > 0) lines.set(c.itemId, [...(lines.get(c.itemId) ?? []), { villaId: c.villaId, quantity: gap }]);
  }
  return [...lines].map(([itemId, split]) => ({ itemId, split, quantity: splitTotal(split) }));
}

// ---------- Splitting a line between villas -------------------------------------

export const splitTotal = (split: VillaSplit | null | undefined) => (split ?? []).reduce((s, x) => s + x.quantity, 0);

/** The villas served by pieces number `from` to `to` of a line: goods arrive in parts. */
export function splitRange(split: VillaSplit | null | undefined, from: number, to: number): { villas: VillaSplit; rest: number } {
  const villas: VillaSplit = [];
  let start = 0;
  for (const s of split ?? []) {
    const quantity = Math.min(to, start + s.quantity) - Math.max(from, start);
    if (quantity > 0) villas.push({ villaId: s.villaId, quantity });
    start += s.quantity;
  }
  return { villas, rest: Math.max(0, to - from - splitTotal(villas)) };
}

/** Fewer pieces than planned: the last villas on the list lose theirs first. */
export const cutSplit = (split: VillaSplit | null, quantity: number): VillaSplit | null => (split ? splitRange(split, 0, quantity).villas : null);

/** quantity x price, exact: a quantity has at most three decimals. */
export function lineSum(quantity: number, unitMinor: bigint | null): bigint {
  return unitMinor === null ? 0n : (BigInt(Math.round(quantity * 1000)) * unitMinor + 500n) / 1000n;
}

/** Shares a sum by weight so that the parts add up to it exactly. */
export function shareOut(total: bigint, weights: bigint[]): bigint[] {
  const all = weights.reduce((s, w) => s + w, 0n);
  if (all <= 0n) return weights.map(() => 0n);
  const parts = weights.map((w) => (total * w) / all);
  let left = total - parts.reduce((s, p) => s + p, 0n);
  const byRest = weights.map((w, i) => ({ i, rest: (total * w) % all })).sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
  for (const { i } of byRest) {
    if (left <= 0n) break;
    parts[i]! += 1n;
    left -= 1n;
  }
  return parts;
}

// ---------- Who bears the cost ---------------------------------------------------

export interface PaidLine {
  description: string;
  quantity: number;
  unitMinor: bigint | null;
  expenseType: string;
  split: VillaSplit | null;
}

export interface CostPart {
  villaId: string | null;
  expenseType: string;
  what: string;
  amountMinor: bigint;
}

/**
 * The sum that was really paid, divided into expense lines. Delivery and discounts are in
 * the paid sum, so they spread over the lines in proportion to price.
 */
export function costParts(lines: PaidLine[], paidMinor: bigint, pays: Exclude<PurchasePays, "store">, orderVillaId: string | null): { parts: CostPart[] } | { error: string } {
  if (lines.length === 0) return { error: "Add what was bought first." };
  const priceless = lines.find((l) => l.unitMinor === null);
  if (priceless && lines.length > 1) return { error: `Enter the price of "${priceless.description}" first, or the sum cannot be divided.` };

  const pieces: { villaId: string | null; expenseType: string; what: string; weight: bigint }[] = [];
  for (const l of lines) {
    const piece = (villaId: string | null, quantity: number) =>
      pieces.push({ villaId, expenseType: l.expenseType, what: `${quantity} × ${l.description}`, weight: priceless ? BigInt(Math.round(quantity * 1000)) : lineSum(quantity, l.unitMinor) });
    if (pays !== "owner") {
      piece(pays === "company" ? orderVillaId : null, l.quantity);
      continue;
    }
    const { villas, rest } = splitRange(l.split, 0, l.quantity);
    villas.forEach((v) => piece(v.villaId, v.quantity));
    if (rest > 0) {
      if (!orderVillaId) return { error: `"${l.description}": ${rest} without a villa. Say which villa they are for, or choose somebody else to pay.` };
      piece(orderVillaId, rest);
    }
  }

  const groups = new Map<string, { villaId: string | null; expenseType: string; what: string[]; weight: bigint }>();
  for (const p of pieces) {
    const key = `${p.villaId}:${p.expenseType}`;
    const g = groups.get(key) ?? { villaId: p.villaId, expenseType: p.expenseType, what: [], weight: 0n };
    g.what.push(p.what);
    g.weight += p.weight;
    groups.set(key, g);
  }
  const rows = [...groups.values()];
  if (rows.every((r) => r.weight === 0n)) return { error: "Enter the prices first, or the sum cannot be divided." };
  const sums = shareOut(paidMinor, rows.map((r) => r.weight));
  return { parts: rows.map((r, i) => ({ villaId: r.villaId, expenseType: r.expenseType, what: r.what.join(", "), amountMinor: sums[i]! })).filter((r) => r.amountMinor > 0n) };
}

const KIND_OF_EXPENSE: Record<string, string> = { linen: "linen_replacement", towel: "towel_replacement", amenity: "toiletries", consumable: "toiletries", chemical: "cleaning", spare_part: "repair" };
export const expenseTypeOf = (itemType: string | null) => (itemType === null ? "other" : (KIND_OF_EXPENSE[itemType] ?? "equipment"));

// ---------- The limit ----------------------------------------------------------------

export interface Limit {
  amountMinor: bigint;
  currency: string;
}

/** A sum that cannot be compared with the limit counts as above it. */
export function aboveLimit(limit: Limit, total: bigint, currency: string | null, unpriced: boolean): boolean {
  return unpriced || currency !== limit.currency || total > limit.amountMinor;
}

/** An order may go out when it is small, or when this much was approved. */
export function orderNeedsYes(limit: Limit | null, order: { totalMinor: bigint | null; currency: string | null; unpriced: boolean; approvedMinor: bigint | null }): boolean {
  if (!limit) return false;
  const total = order.totalMinor ?? 0n;
  if (!aboveLimit(limit, total, order.currency, order.unpriced)) return false;
  return order.approvedMinor === null || total > order.approvedMinor;
}

// ---------- Writing to the supplier -----------------------------------------------

/** An Indonesian number is often written 0812...; WhatsApp needs 62812... */
export function whatsappNumber(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^00/, "");
  if (digits.length < 8) return null;
  return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
}

export function orderMessage(o: { company: string; contact: string | null; poCode: string; needBy: string | null; lines: { description: string; quantity: number; unit: string }[] }): string {
  return [
    `Halo${o.contact ? ` ${o.contact}` : ""}, kami dari ${o.company} ingin memesan:`,
    "",
    ...o.lines.map((l, i) => `${i + 1}. ${l.description}: ${l.quantity.toLocaleString("id-ID")} ${l.unit}`),
    "",
    `No. pesanan: ${o.poCode}`,
    ...(o.needBy ? [`Dibutuhkan sebelum: ${o.needBy}`] : []),
    "Mohon konfirmasi harga total dan tanggal kirim. Terima kasih.",
  ].join("\n");
}

// ---------- The list to start from ----------------------------------------------------

/** Things a rented villa usually has. A start only: every line can be changed or removed. */
export const USUAL_LIST: { name: string; itemType: string; unit: string; per: Per; quantity: number }[] = [
  ["Bed sheet set", "linen", "set", "bedroom", 3],
  ["Duvet", "linen", "pcs", "bedroom", 1],
  ["Duvet cover", "linen", "pcs", "bedroom", 3],
  ["Mattress protector", "linen", "pcs", "bedroom", 2],
  ["Pillow", "linen", "pcs", "guest", 2],
  ["Pillow case", "linen", "pcs", "guest", 6],
  ["Bath towel", "towel", "pcs", "guest", 3],
  ["Hand towel", "towel", "pcs", "guest", 3],
  ["Pool towel", "towel", "pcs", "guest", 2],
  ["Bath mat", "towel", "pcs", "bathroom", 2],
  ["Bathrobe", "linen", "pcs", "guest", 1],
  ["Hairdryer", "appliance", "pcs", "bathroom", 1],
  ["Safe", "equipment", "pcs", "bedroom", 1],
  ["Clothes hanger", "equipment", "pcs", "guest", 5],
  ["Bathroom tray", "equipment", "pcs", "bathroom", 1],
  ["Soap dispenser", "equipment", "pcs", "bathroom", 3],
  ["Waste bin", "equipment", "pcs", "bathroom", 1],
  ["Room fragrance", "amenity", "pcs", "bedroom", 1],
  ["Shampoo", "amenity", "bottle", "bathroom", 1],
  ["Conditioner", "amenity", "bottle", "bathroom", 1],
  ["Shower gel", "amenity", "bottle", "bathroom", 1],
  ["Hand soap", "amenity", "bottle", "bathroom", 1],
  ["Slippers", "amenity", "pair", "guest", 2],
  ["Kettle", "appliance", "pcs", "villa", 1],
  ["Coffee machine", "appliance", "pcs", "villa", 1],
  ["Iron and board", "appliance", "set", "villa", 1],
  ["Plate set", "equipment", "set", "guest", 1],
  ["Glass", "equipment", "pcs", "guest", 2],
  ["Cutlery set", "equipment", "set", "guest", 1],
  ["Cookware set", "equipment", "set", "villa", 1],
  ["Umbrella", "equipment", "pcs", "bedroom", 1],
  ["First aid kit", "equipment", "pcs", "villa", 1],
  ["Fire extinguisher", "equipment", "pcs", "villa", 1],
].map(([name, itemType, unit, per, quantity]) => ({ name, itemType, unit, per, quantity }) as (typeof USUAL_LIST)[number]);

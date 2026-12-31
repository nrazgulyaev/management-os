"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { AuthorizationError, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { freeVillaIds } from "@/features/availability/occupancy";
import { letSystemChooseVilla, moveBooking, planMove } from "@/features/bookings/move";
import { listBoardVillas } from "./board";
import type { MovePlan, NightsPreview, Outcome } from "./board-types";
import { applyNights, createBlocks, removeBlock, undoChange, type UndoOffer } from "./changes";
import { EditRefused, planNights } from "./nights";

const uuid = z.string().uuid();
const day = z.string().date();
const minor = z.number().int().positive().max(1e14);

const selection = z
  .object({
    villaIds: z.array(uuid).min(1).max(300),
    from: day,
    to: day,
    weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  })
  .refine((s) => s.from < s.to, "Choose at least one night.");

const change = z.object({
  price: z
    .union([z.object({ set: minor }).strict(), z.object({ percent: z.number().min(-90).max(500) }).strict()])
    .nullable()
    .optional(),
  minStay: z.number().int().min(1).max(365).nullable().optional(),
  closed: z.boolean().optional(),
  closedToArrival: z.boolean().optional(),
  closedToDeparture: z.boolean().optional(),
});

const target = z.object({ villaId: uuid, checkIn: day, checkOut: day });

/** Permission, input, company; refusals come back as a sentence, not as a crash. */
async function run<I, T>(
  permission: string,
  schema: z.ZodType<I>,
  input: unknown,
  fn: (input: I, who: { organizationId: string; userId: string | null }) => Promise<Outcome<T>>,
): Promise<Outcome<T>> {
  try {
    const ctx = await requirePermission(permission);
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the values." };
    if (!getDb()) return { ok: false, error: "Database is not configured." };
    return await fn(parsed.data, { organizationId: await requireOrgId(), userId: ctx.appUser?.id ?? null });
  } catch (err) {
    if (err instanceof EditRefused) return { ok: false, error: err.message };
    if (err instanceof AuthorizationError) return { ok: false, error: "Your role does not allow this." };
    throw err;
  }
}

function refresh() {
  revalidatePath("/dashboard/bookings/calendar");
  revalidatePath("/dashboard/pricing/calendar");
}

export async function previewNightsAction(input: unknown): Promise<Outcome<{ preview: NightsPreview }>> {
  return run("dynamic_pricing.write", z.object({ selection, change }), input, async (i, who) => ({
    ok: true,
    preview: (await planNights(who.organizationId, i.selection, i.change)).preview,
  }));
}

export async function applyNightsAction(input: unknown): Promise<Outcome<{ undo: UndoOffer; changed: number }>> {
  const done = await run("dynamic_pricing.write", z.object({ selection, change, fingerprint: z.string().max(64) }), input, (i, who) =>
    applyNights(who, i.selection, i.change, i.fingerprint),
  );
  if (done.ok) refresh();
  return done;
}

export async function createBlocksAction(input: unknown): Promise<Outcome<{ undo: UndoOffer }>> {
  const schema = z
    .object({
      villaIds: z.array(uuid).min(1).max(100),
      from: day,
      to: day,
      blockType: z.enum(["maintenance_block", "deep_cleaning", "inspection", "out_of_order", "internal_hold"]),
      title: z.string().trim().min(2, "Write a few words about the block.").max(160),
    })
    .refine((s) => s.from < s.to, "Choose at least one night.");
  const done = await run("availability.write", schema, input, (i, who) => createBlocks(who, i));
  if (done.ok) refresh();
  return done;
}

export async function removeBlockAction(input: unknown): Promise<Outcome<{ undo: UndoOffer }>> {
  const done = await run("availability.write", z.object({ blockId: uuid }), input, (i, who) => removeBlock(who, i.blockId));
  if (done.ok) refresh();
  return done;
}

export async function undoCalendarChangeAction(input: unknown): Promise<Outcome<{ summary: string; next: UndoOffer | null }>> {
  const done = await run("bookings.read", z.object({ id: uuid }), input, async (i, who) => {
    const [prices, blocks] = await Promise.all([allowed("dynamic_pricing.write"), allowed("availability.write")]);
    return undoChange(who, i.id, (kind) => (kind === "nights" ? prices : blocks));
  });
  if (done.ok) refresh();
  return done;
}

async function allowed(permission: string): Promise<boolean> {
  try {
    await requirePermission(permission);
    return true;
  } catch (err) {
    if (err instanceof AuthorizationError) return false;
    throw err;
  }
}

export async function planMoveAction(input: unknown): Promise<Outcome<{ plan: MovePlan }>> {
  return run("bookings.write", z.object({ bookingId: uuid, to: target }), input, (i, who) => planMove(who.organizationId, i.bookingId, i.to));
}

export async function moveBookingAction(input: unknown): Promise<Outcome<{ tasksMoved: number }>> {
  const schema = z.object({
    bookingId: uuid,
    to: target,
    expected: target,
    totalMinor: z.number().int().min(0).max(1e14).nullable(),
  });
  const done = await run("bookings.write", schema, input, (i, who) =>
    moveBooking({ ...i, organizationId: who.organizationId, actorUserId: who.userId }),
  );
  if (done.ok) {
    refresh();
    revalidatePath("/dashboard/bookings", "layout");
  }
  return done;
}

/** A person chose the villa of a booking sold as a type; now the system may choose again. */
export async function letSystemChooseVillaAction(input: unknown): Promise<Outcome> {
  const done = await run("bookings.write", z.object({ bookingId: uuid }), input, (i, who) =>
    letSystemChooseVilla({ ...i, organizationId: who.organizationId, actorUserId: who.userId }),
  );
  if (done.ok) {
    refresh();
    revalidatePath("/dashboard/bookings", "layout");
  }
  return done;
}

/** Villas with nothing on [from, to). */
export async function freeVillasAction(input: unknown): Promise<Outcome<{ villaIds: string[] }>> {
  const schema = z.object({ from: day, to: day }).refine((s) => s.from < s.to, "Check-out must be after check-in.");
  return run("bookings.read", schema, input, async (i, who) => {
    const db = getDb()!;
    const all = await listBoardVillas(db, who.organizationId);
    return { ok: true, villaIds: [...(await freeVillaIds(db, all.map((v) => v.id), i.from, i.to))] };
  });
}

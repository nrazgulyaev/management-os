"use server";

import { revalidatePath } from "next/cache";
import { and, eq, gt, isNull, lt, notInArray, or } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { villaCalendarBlocks } from "@/lib/db/schema/availability";
import { projects, villas } from "@/lib/db/schema/projects";
import { bookings } from "@/lib/db/schema/bookings";
import {
  findVillaConflicts,
  unavailableMessage,
  unavailableReason,
  withVillaLock,
} from "./occupancy";
import { blockNights } from "./villa-availability";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { orgOfVilla, ownedRow } from "@/lib/tenancy/row-owner";
import {
  assignBookingToVillaSchema,
  cancelCalendarBlockSchema,
  createCalendarBlockSchema,
} from "./schema";
import {
  syncBookingCalendarBlock,
} from "./services";
import type { ActionResult } from "@/features/projects/actions";

export async function createVillaCalendarBlockAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { blockId?: string }> {
  await requirePermission("availability.write");
  const raw = Object.fromEntries(formData.entries());
  // Booleans arrive as "on" / undefined; normalise.
  const normalised = {
    ...raw,
    ownerVisible: raw.ownerVisible === "on" || raw.ownerVisible === "true",
    guestVisible: raw.guestVisible === "on" || raw.guestVisible === "true",
    projectId: raw.projectId || null,
    description: raw.description || null,
  };
  const parsed = createCalendarBlockSchema.safeParse(normalised);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();

  const startsAt = new Date(parsed.data.startsAt);
  const endsAt = new Date(parsed.data.endsAt);
  // Tenant scope: the villaId is the cross-org vector. Villas carry no org
  // column — resolve via projects.organization_id and reject foreign/missing
  // villas before any insert (also resolves project_id when not supplied).
  const [v] = await db
    .select({ projectId: villas.projectId, orgId: projects.organizationId })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(eq(villas.id, parsed.data.villaId))
    .limit(1);
  if (!v || v.orgId !== organizationId) {
    return { ok: false, error: "Villa not found." };
  }
  const projectId = parsed.data.projectId ?? v.projectId ?? null;

  const [from, to] = blockNights(startsAt, endsAt);
  const saved = await withVillaLock(parsed.data.villaId, async (tx) => {
    // A guest who has already left does not stop work on the villa, and a block
    // needs no cleaning time around it.
    const conflict = (await findVillaConflicts(tx, { villaId: parsed.data.villaId, from, to })).find(
      (c) => c.bookingStatus !== "checked_out" && c.reason !== "turnover",
    );
    if (conflict) {
      if (conflict.source !== "booking") return { refused: unavailableMessage(unavailableReason(conflict)) };
      const [b] = await tx
        .select({ code: bookings.bookingCode })
        .from(bookings)
        .where(and(eq(bookings.id, conflict.sourceId!), eq(bookings.organizationId, organizationId)))
        .limit(1);
      return { refused: `Conflicts with booking ${b?.code ?? ""} on those nights.` };
    }
    const [row] = await tx
    .insert(villaCalendarBlocks)
    .values({
      organizationId,
      villaId: parsed.data.villaId,
      projectId,
      blockType: parsed.data.blockType,
      sourceType: "manual",
      sourceId: null,
      startsAt,
      endsAt,
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      status: "active",
      ownerVisible: parsed.data.ownerVisible ?? false,
      guestVisible: parsed.data.guestVisible ?? false,
      createdBy: me?.id ?? null,
    })
    .returning({ id: villaCalendarBlocks.id });
    return { id: row!.id };
  });
  if ("refused" in saved) return { ok: false, error: saved.refused! };
  const blockId = saved.id;

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "availability.block.create",
    entityType: "villa_calendar_block",
    entityId: blockId,
    after: {
      villaId: parsed.data.villaId,
      blockType: parsed.data.blockType,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
    },
  });

  revalidatePath("/dashboard/availability");
  revalidatePath("/dashboard/availability/blocks");
  return { ok: true, blockId };
}

export async function cancelVillaCalendarBlockAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("availability.write");
  const parsed = cancelCalendarBlockSchema.safeParse(
    Object.fromEntries(formData.entries()),
  );
  if (!parsed.success) return { ok: false, error: "Missing block id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();

  // Tenant scope: a block that is not this company's reads as not-found.
  // Unstamped blocks belong to the villa's company.
  const ownBlock = and(
    eq(villaCalendarBlocks.id, parsed.data.id),
    ownedRow(
      villaCalendarBlocks.organizationId,
      organizationId,
      orgOfVilla(villaCalendarBlocks.villaId),
    ),
  );
  const [before] = await db
    .select()
    .from(villaCalendarBlocks)
    .where(ownBlock)
    .limit(1);
  if (!before) {
    return { ok: false, error: "Block not found." };
  }
  if (before.sourceType === "booking") {
    return {
      ok: false,
      error:
        "Booking-sourced blocks cannot be cancelled directly — cancel the booking instead.",
    };
  }
  if (before.status !== "active") {
    return { ok: false, error: `Block is already ${before.status}.` };
  }

  await db
    .update(villaCalendarBlocks)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(ownBlock);

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "availability.block.cancel",
    entityType: "villa_calendar_block",
    entityId: parsed.data.id,
    before: { status: before.status },
    after: { status: "cancelled" },
  });

  revalidatePath("/dashboard/availability");
  revalidatePath("/dashboard/availability/blocks");
  return { ok: true };
}

/**
 * Re-point a booking to a different villa. Validates that the target
 * villa is free for the booking's check-in/check-out, then updates the
 * booking and re-syncs its calendar block.
 */
export async function assignBookingToVillaAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("front_office.write");
  const parsed = assignBookingToVillaSchema.safeParse(
    Object.fromEntries(formData.entries()),
  );
  if (!parsed.success) return { ok: false, error: "Missing booking or villa id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();

  // Tenant scope: a foreign bookingId must 404 before any reassignment.
  const [booking] = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.id, parsed.data.bookingId),
        eq(bookings.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!booking) return { ok: false, error: "Booking not found." };

  // The *target* villa must belong to the same org. Villas carry no org
  // column — resolve via projects.organization_id (mirrors listProjects/#241).
  const [targetVilla] = await db
    .select({ orgId: projects.organizationId })
    .from(villas)
    .leftJoin(projects, eq(projects.id, villas.projectId))
    .where(eq(villas.id, parsed.data.villaId))
    .limit(1);
  if (!targetVilla || targetVilla.orgId !== organizationId) {
    return { ok: false, error: "Target villa not found." };
  }

  const refused = await withVillaLock([booking.villaId, parsed.data.villaId], async (tx) => {
    const [conflict] = await findVillaConflicts(tx, {
      villaId: parsed.data.villaId,
      from: booking.checkIn,
      to: booking.checkOut,
      exclude: { bookingId: booking.id },
    });
    if (conflict) return unavailableMessage(unavailableReason(conflict));
    await tx
      .update(bookings)
      .set({ villaId: parsed.data.villaId, updatedAt: new Date() })
      .where(
        and(
          eq(bookings.id, parsed.data.bookingId),
          eq(bookings.organizationId, organizationId),
        ),
      );
    return null;
  });
  if (refused) return { ok: false, error: refused };

  // Re-sync — the existing block (if any) gets updated to the new villa.
  await syncBookingCalendarBlock(parsed.data.bookingId, me?.id ?? null);

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "front_office.booking.reassign_villa",
    entityType: "booking",
    entityId: parsed.data.bookingId,
    before: { villaId: booking.villaId },
    after: { villaId: parsed.data.villaId },
  });

  revalidatePath("/dashboard/front-office");
  revalidatePath("/dashboard/availability");
  return { ok: true };
}

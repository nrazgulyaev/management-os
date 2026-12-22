import "server-only";
import { and, eq } from "drizzle-orm";
import type { getDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { owners, payoutMethods } from "@/lib/db/schema/ownership";
import { contacts } from "@/lib/db/schema/contacts";
import { bookings } from "@/lib/db/schema/bookings";
import { guests } from "@/lib/db/schema/guests";

/**
 * Org-ownership checks for ids that arrive from a form / RPC payload.
 *
 * Server actions are RPCs: a caller can post any uuid. Updates/deletes are
 * already org-scoped, but CREATE actions that *reference* another row
 * (villaId, ownerId, contactId …) must also prove that row is in the caller's
 * org — otherwise a tenant can attach its records to another tenant's villa,
 * owner or buyer (found by the Dec-2026 write-path run, B1–B5).
 *
 * Each helper returns true when the id is absent (nullable FK) or owned.
 */
type Db = NonNullable<ReturnType<typeof getDb>>;

export async function villaInOrg(db: Db, villaId: string | null | undefined, orgId: string) {
  if (!villaId) return true;
  const [row] = await db
    .select({ id: villas.id })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, villaId), eq(projects.organizationId, orgId)))
    .limit(1);
  return Boolean(row);
}

export async function projectInOrg(db: Db, projectId: string | null | undefined, orgId: string) {
  if (!projectId) return true;
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)))
    .limit(1);
  return Boolean(row);
}

export async function ownerInOrg(db: Db, ownerId: string | null | undefined, orgId: string) {
  if (!ownerId) return true;
  const [row] = await db
    .select({ id: owners.id })
    .from(owners)
    .where(and(eq(owners.id, ownerId), eq(owners.organizationId, orgId)))
    .limit(1);
  return Boolean(row);
}

/** A payout method is owned through its owner; it must also belong to `ownerId`. */
export async function payoutMethodInOrg(
  db: Db,
  payoutMethodId: string | null | undefined,
  ownerId: string,
  orgId: string,
) {
  if (!payoutMethodId) return true;
  const [row] = await db
    .select({ id: payoutMethods.id })
    .from(payoutMethods)
    .innerJoin(owners, eq(owners.id, payoutMethods.ownerId))
    .where(
      and(
        eq(payoutMethods.id, payoutMethodId),
        eq(payoutMethods.ownerId, ownerId),
        eq(owners.organizationId, orgId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function contactInOrg(db: Db, contactId: string | null | undefined, orgId: string) {
  if (!contactId) return true;
  const [row] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.organizationId, orgId)))
    .limit(1);
  return Boolean(row);
}

export async function bookingInOrg(db: Db, bookingId: string | null | undefined, orgId: string) {
  if (!bookingId) return true;
  const [row] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.organizationId, orgId)))
    .limit(1);
  return Boolean(row);
}

export async function guestInOrg(db: Db, guestId: string | null | undefined, orgId: string) {
  if (!guestId) return true;
  const [row] = await db
    .select({ id: guests.id })
    .from(guests)
    .where(and(eq(guests.id, guestId), eq(guests.organizationId, orgId)))
    .limit(1);
  return Boolean(row);
}

/** Every provided anchor (villa / project / booking) must be in the caller's org. */
export async function anchorsInOrg(
  db: Db,
  anchors: { villaId?: string | null; projectId?: string | null; bookingId?: string | null },
  orgId: string,
): Promise<boolean> {
  const [v, p, b] = await Promise.all([
    villaInOrg(db, anchors.villaId, orgId),
    projectInOrg(db, anchors.projectId, orgId),
    bookingInOrg(db, anchors.bookingId, orgId),
  ]);
  return v && p && b;
}

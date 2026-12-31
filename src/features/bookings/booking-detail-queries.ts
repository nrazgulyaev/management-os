import "server-only";

import { and, asc, desc, eq, gte, isNull, or } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { bookings, bookingChannels, guests } from "@/lib/db/schema/bookings";
import {
  bookingGuests,
  bookingCharges,
  bookingPayments,
  bookingMeta,
} from "@/lib/db/schema/booking-detail";
import { villas, projects } from "@/lib/db/schema/projects";
import { villaSalesTypes } from "@/lib/db/schema/sales-types";
import { requireOrgId } from "@/features/auth/require-org";
import { owners, ownershipShares } from "@/lib/db/schema/ownership";
import { ownerBookingSummaries } from "@/lib/db/schema/owner-bookings";
import { ownerStatements } from "@/lib/db/schema/finance";
import { channelCalendarEvents } from "@/lib/db/schema/integrations";
import { auditEvents } from "@/lib/db/schema/audit";
import { appUsers } from "@/lib/db/schema/identity";

/**
 * Phase 2.x — Booking detail aggregate.
 *
 * One rich read for the booking detail surface, joining the data the detail
 * mock needs that `getBookingById` (the slim list row) doesn't carry: the
 * guest contact, the villa's project + active owner, the owner-statement the
 * booking settles into, and the last channel-calendar sync. Sections with no
 * backing table (per-line charges, Stripe settlement, named party members)
 * are derived or empty-stated by the page, never fabricated here.
 */

function num(v: string | null): number {
  return v === null ? 0 : Number(v);
}

export interface BookingDetail {
  id: string;
  bookingCode: string;
  status: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number | null;
  children: number | null;
  currency: string;
  grossAmount: number;
  cleaningFeeAmount: number;
  channelFeeAmount: number;
  paymentFeeAmount: number;
  netExpectedAmount: number | null;
  notes: string | null;
  sourceReference: string | null;
  createdAt: string;
  updatedAt: string;
  villaId: string;
  villaCode: string | null;
  villaName: string | null;
  /** Sold as a type of identical villas. */
  salesType: { id: string; name: string; settleDays: number; pinned: boolean } | null;
  projectId: string | null;
  projectName: string | null;
  channelKey: string | null;
  channelName: string | null;
  guestId: string | null;
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  guestNationality: string | null;
  owner: {
    name: string;
    model: string;
    startsOn: string | null;
    email: string | null;
  } | null;
  statement: { id: string; code: string; status: string } | null;
  lastSyncedAt: string | null;
}

export async function getBookingDetail(id: string): Promise<BookingDetail | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();

  const [row] = await db
    .select({
      b: bookings,
      villaCode: villas.unitCode,
      villaName: villas.name,
      typeName: villaSalesTypes.name,
      settleDays: villaSalesTypes.settleDays,
      projectId: villas.projectId,
      projectName: projects.name,
      channelKey: bookingChannels.key,
      channelName: bookingChannels.name,
      guestId: guests.id,
      guestName: guests.fullName,
      guestEmail: guests.email,
      guestPhone: guests.phone,
      guestNationality: guests.nationality,
    })
    .from(bookings)
    .innerJoin(villas, eq(villas.id, bookings.villaId))
    .leftJoin(projects, eq(projects.id, villas.projectId))
    .leftJoin(villaSalesTypes, eq(villaSalesTypes.id, bookings.salesTypeId))
    .leftJoin(bookingChannels, eq(bookingChannels.id, bookings.channelId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(eq(bookings.id, id), eq(bookings.organizationId, organizationId)))
    .limit(1);

  if (!row) return null;
  const b = row.b;

  const [ownerRow, stmtRow, syncRow] = await Promise.all([
    db
      .select({
        name: owners.displayName,
        model: ownershipShares.model,
        startsOn: ownershipShares.startsOn,
        email: owners.email,
      })
      .from(ownershipShares)
      .innerJoin(owners, eq(owners.id, ownershipShares.ownerId))
      .where(
        and(
          eq(ownershipShares.villaId, b.villaId),
          eq(ownershipShares.status, "active"),
        ),
      )
      .orderBy(desc(ownershipShares.sharePercent))
      .limit(1)
      .catch(() => []),
    db
      .select({
        id: ownerStatements.id,
        code: ownerStatements.statementCode,
        status: ownerStatements.status,
      })
      .from(ownerBookingSummaries)
      .innerJoin(
        ownerStatements,
        eq(ownerStatements.id, ownerBookingSummaries.statementId),
      )
      .where(eq(ownerBookingSummaries.bookingId, id))
      .limit(1)
      .catch(() => []),
    db
      .select({ lastSeenAt: channelCalendarEvents.lastSeenAt })
      .from(channelCalendarEvents)
      .where(eq(channelCalendarEvents.bookingId, id))
      .orderBy(desc(channelCalendarEvents.lastSeenAt))
      .limit(1)
      .catch(() => []),
  ]);

  const owner = ownerRow[0]
    ? {
        name: ownerRow[0].name,
        model: ownerRow[0].model,
        startsOn: ownerRow[0].startsOn,
        email: ownerRow[0].email,
      }
    : null;

  return {
    id: b.id,
    bookingCode: b.bookingCode,
    status: b.status,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    nights: b.nights,
    adults: b.adults,
    children: b.children,
    currency: b.currency,
    grossAmount: num(b.grossAmount),
    cleaningFeeAmount: num(b.cleaningFeeAmount),
    channelFeeAmount: num(b.channelFeeAmount),
    paymentFeeAmount: num(b.paymentFeeAmount),
    netExpectedAmount: b.netExpectedAmount === null ? null : num(b.netExpectedAmount),
    notes: b.notes,
    sourceReference: b.sourceReference,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
    villaId: b.villaId,
    villaCode: row.villaCode ?? null,
    villaName: row.villaName ?? null,
    salesType: b.salesTypeId ? { id: b.salesTypeId, name: row.typeName ?? "a pool", settleDays: row.settleDays ?? 0, pinned: b.villaPinnedAt !== null } : null,
    projectId: row.projectId ?? null,
    projectName: row.projectName ?? null,
    channelKey: row.channelKey ?? null,
    channelName: row.channelName ?? null,
    guestId: row.guestId ?? null,
    guestName: row.guestName ?? null,
    guestEmail: row.guestEmail ?? null,
    guestPhone: row.guestPhone ?? null,
    guestNationality: row.guestNationality ?? null,
    owner,
    statement: stmtRow[0]
      ? { id: stmtRow[0].id, code: stmtRow[0].code, status: stmtRow[0].status }
      : null,
    lastSyncedAt: syncRow[0]?.lastSeenAt
      ? syncRow[0].lastSeenAt.toISOString()
      : null,
  };
}

export interface BookingAuditRow {
  id: string;
  action: string;
  actorName: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  createdAt: string;
}

/** Audit timeline scoped to one booking (the shared listAuditEvents ignores
 * its entity filter, so we query the indexed entity columns directly). */
export async function listBookingAuditTimeline(
  bookingId: string,
): Promise<BookingAuditRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select({ e: auditEvents, actorName: appUsers.fullName })
    .from(auditEvents)
    .leftJoin(appUsers, eq(appUsers.id, auditEvents.actorUserId))
    .where(
      and(
        eq(auditEvents.entityType, "booking"),
        eq(auditEvents.entityId, bookingId),
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
    .limit(50);

  return rows.map((r) => ({
    id: r.e.id,
    action: r.e.action,
    actorName: r.actorName,
    before: r.e.before,
    after: r.e.after,
    metadata: r.e.metadata,
    createdAt: r.e.createdAt.toISOString(),
  }));
}

/* ------------------ booking-detail data layer (0120) ------------------ */

export interface BookingPartyGuest {
  id: string;
  fullName: string;
  role: string; // primary | accompanying | child
  kind: string; // adult | child
  isLeadBooker: boolean;
  ownerVillaCode: string | null;
  ageYears: number | null;
  email: string | null;
  phone: string | null;
  nationality: string | null;
  idType: string | null;
  idLast4: string | null;
  idVerified: boolean;
}

export async function listBookingParty(
  bookingId: string,
): Promise<BookingPartyGuest[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(bookingGuests)
    .where(eq(bookingGuests.bookingId, bookingId))
    .orderBy(asc(bookingGuests.sortOrder));
  return rows.map((r) => ({
    id: r.id,
    fullName: r.fullName,
    role: r.role,
    kind: r.kind,
    isLeadBooker: r.isLeadBooker,
    ownerVillaCode: r.ownerVillaCode,
    ageYears: r.ageYears,
    email: r.email,
    phone: r.phone,
    nationality: r.nationality,
    idType: r.idType,
    idLast4: r.idLast4,
    idVerified: r.idVerified,
  }));
}

export interface BookingChargeLine {
  id: string;
  chargeType: string;
  description: string;
  amount: number;
  currency: string;
  note: string | null;
  occurredOn: string | null;
}

export async function listBookingChargeLines(
  bookingId: string,
): Promise<BookingChargeLine[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(bookingCharges)
    .where(eq(bookingCharges.bookingId, bookingId))
    .orderBy(asc(bookingCharges.sortOrder));
  return rows.map((r) => ({
    id: r.id,
    chargeType: r.chargeType,
    description: r.description,
    amount: Number(r.amount),
    currency: r.currency,
    note: r.note,
    occurredOn: r.occurredOn,
  }));
}

export interface BookingPaymentRow {
  provider: string;
  providerPaymentId: string | null;
  method: string | null;
  cardBrand: string | null;
  cardLast4: string | null;
  amount: number | null;
  currency: string;
  status: string;
  capturedAt: string | null;
  receivedAt: string | null;
  captureNote: string | null;
}

export async function getBookingPayment(
  bookingId: string,
): Promise<BookingPaymentRow | null> {
  const db = getDb();
  if (!db) return null;
  const [r] = await db
    .select()
    .from(bookingPayments)
    // A refund is a negative row; this card shows the payment.
    .where(and(eq(bookingPayments.bookingId, bookingId), or(isNull(bookingPayments.amount), gte(bookingPayments.amount, "0"))))
    .orderBy(desc(bookingPayments.createdAt))
    .limit(1);
  if (!r) return null;
  return {
    provider: r.provider,
    providerPaymentId: r.providerPaymentId,
    method: r.method,
    cardBrand: r.cardBrand,
    cardLast4: r.cardLast4,
    amount: r.amount === null ? null : Number(r.amount),
    currency: r.currency,
    status: r.status,
    capturedAt: r.capturedAt ? r.capturedAt.toISOString() : null,
    receivedAt: r.receivedAt ? r.receivedAt.toISOString() : null,
    captureNote: r.captureNote,
  };
}

/* --------------------- payment ledger + paid summary -------------------- */

export interface BookingPaymentLine {
  id: string;
  provider: string;
  method: string | null;
  amount: number;
  currency: string;
  status: string;
  receivedAt: string | null;
  capturedAt: string | null;
  captureNote: string | null;
}

export type BookingPaidStatus = "paid" | "partially_paid" | "unpaid";

export interface BookingPaymentSummary {
  currency: string;
  /** Booking gross — the amount due. */
  grossAmount: number;
  /** Sum of non-refunded / non-failed payments. */
  paidAmount: number;
  /** grossAmount − paidAmount, floored at 0. */
  outstandingAmount: number;
  status: BookingPaidStatus;
  payments: BookingPaymentLine[];
}

/**
 * Paid/outstanding summary + the full payment ledger for one booking.
 *
 * Org-scoped: the booking row is fetched ANDed with the caller's org, so a
 * cross-org id 404s (returns null) before any payment row is read. Paid status
 * is DERIVED (sum of captured/pending payments vs booking gross) — no
 * denormalized status column, so it can never drift from the ledger.
 */
export async function getBookingPaymentSummary(
  bookingId: string,
): Promise<BookingPaymentSummary | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();

  const [bk] = await db
    .select({ currency: bookings.currency, grossAmount: bookings.grossAmount })
    .from(bookings)
    .where(
      and(eq(bookings.id, bookingId), eq(bookings.organizationId, organizationId)),
    )
    .limit(1);
  if (!bk) return null;

  const rows = await db
    .select()
    .from(bookingPayments)
    .where(
      and(
        eq(bookingPayments.bookingId, bookingId),
        eq(bookingPayments.organizationId, organizationId),
      ),
    )
    .orderBy(desc(bookingPayments.receivedAt), desc(bookingPayments.createdAt));

  const payments: BookingPaymentLine[] = rows.map((r) => ({
    id: r.id,
    provider: r.provider,
    method: r.method,
    amount: r.amount === null ? 0 : Number(r.amount),
    currency: r.currency,
    status: r.status,
    receivedAt: r.receivedAt ? r.receivedAt.toISOString() : null,
    capturedAt: r.capturedAt ? r.capturedAt.toISOString() : null,
    captureNote: r.captureNote,
  }));

  const grossAmount = num(bk.grossAmount);
  // Only money that actually landed counts toward paid: captured/pending in,
  // refunded/failed excluded.
  const paidAmount = payments.reduce(
    (s, p) =>
      p.status === "refunded" || p.status === "failed" ? s : s + p.amount,
    0,
  );
  const outstandingAmount = Math.max(0, grossAmount - paidAmount);
  const status: BookingPaidStatus =
    paidAmount <= 0
      ? "unpaid"
      : outstandingAmount <= 0.005
        ? "paid"
        : "partially_paid";

  return {
    currency: bk.currency,
    grossAmount,
    paidAmount,
    outstandingAmount,
    status,
    payments,
  };
}

export interface BookingMetaRow {
  dietary: string | null;
  mobility: string | null;
  opsNotes: string | null;
  syncMessagesAutoReplied: number;
  syncMessagesRouted: number;
  syncLastAt: string | null;
}

export async function getBookingMeta(
  bookingId: string,
): Promise<BookingMetaRow | null> {
  const db = getDb();
  if (!db) return null;
  const [r] = await db
    .select()
    .from(bookingMeta)
    .where(eq(bookingMeta.bookingId, bookingId))
    .limit(1);
  if (!r) return null;
  return {
    dietary: r.dietary,
    mobility: r.mobility,
    opsNotes: r.opsNotes,
    syncMessagesAutoReplied: r.syncMessagesAutoReplied,
    syncMessagesRouted: r.syncMessagesRouted,
    syncLastAt: r.syncLastAt ? r.syncLastAt.toISOString() : null,
  };
}

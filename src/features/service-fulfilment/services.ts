import "server-only";

import { baliDate } from "@/lib/stay-dates";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import {
  guestServiceFulfilments,
  guestServiceRatings,
  serviceFulfilmentEvents,
  serviceFulfilmentFinanceLinks,
  serviceVendorInvoices,
  serviceVendorServices,
  serviceVendorTokens,
  serviceVendors,
  type GuestServiceFulfilment,
  type GuestServiceRating,
  type ServiceFulfilmentEvent,
  type ServiceVendor,
  type ServiceVendorInvoice,
  type ServiceVendorService,
  type ServiceVendorToken,
} from "@/lib/db/schema/service-fulfilment";
import {
  guestServiceOrders,
  guestServices,
  guestServiceOptions,
  type GuestServiceOrder,
  type GuestService,
} from "@/lib/db/schema/guest-services";
import {
  villas,
  type Villa,
} from "@/lib/db/schema/projects";
import { hashVendorToken } from "./vendor-token";
import { serviceVendorOwnedByOrg } from "./vendor-scope";

/**
 * Read-only services for the service-fulfilment domain.
 * Mutations live in `actions.ts` (server actions) and `finance-bridge.ts`.
 */

export async function listServiceVendors(opts?: {
  status?: "active" | "paused" | "archived";
  vendorType?: string;
  limit?: number;
}): Promise<ServiceVendor[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const filters = [
    serviceVendorOwnedByOrg(organizationId),
  ];
  if (opts?.status) filters.push(eq(serviceVendors.status, opts.status));
  if (opts?.vendorType)
    filters.push(eq(serviceVendors.vendorType, opts.vendorType));
  return db
    .select()
    .from(serviceVendors)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(serviceVendors.displayName)
    .limit(opts?.limit ?? 200);
}

export async function getServiceVendorById(
  id: string,
): Promise<ServiceVendor | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const [row] = await db
    .select()
    .from(serviceVendors)
    .where(
      and(
        eq(serviceVendors.id, id),
        serviceVendorOwnedByOrg(organizationId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export interface VendorServiceRow {
  link: ServiceVendorService;
  service: GuestService | null;
}

export async function listVendorServices(
  vendorId: string,
): Promise<VendorServiceRow[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const rows = await db
    .select({ link: serviceVendorServices, service: guestServices })
    .from(serviceVendorServices)
    .leftJoin(
      guestServices,
      eq(guestServices.id, serviceVendorServices.serviceId),
    )
    .where(
      and(
        eq(serviceVendorServices.vendorId, vendorId),
        eq(serviceVendorServices.organizationId, organizationId),
      ),
    )
    .orderBy(guestServices.name);
  return rows.map((r) => ({ link: r.link, service: r.service ?? null }));
}

export interface FulfilmentRow {
  fulfilment: GuestServiceFulfilment;
  order: GuestServiceOrder | null;
  service: GuestService | null;
  vendor: ServiceVendor | null;
  villa: Villa | null;
  /** Where the money of the job is. Only the list of jobs fills it in. */
  income?: string | null;
}

export async function listGuestServiceFulfilments(opts?: {
  status?: GuestServiceFulfilment["status"];
  vendorId?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
}): Promise<FulfilmentRow[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const filters: ReturnType<typeof eq>[] = [
    eq(guestServiceFulfilments.organizationId, organizationId),
  ];
  if (opts?.status)
    filters.push(eq(guestServiceFulfilments.status, opts.status));
  if (opts?.vendorId)
    filters.push(eq(guestServiceFulfilments.vendorId, opts.vendorId));
  const rows = await db
    .select({
      fulfilment: guestServiceFulfilments,
      order: guestServiceOrders,
      service: guestServices,
      vendor: serviceVendors,
      villa: villas,
      income: serviceFulfilmentFinanceLinks.status,
    })
    .from(guestServiceFulfilments)
    .leftJoin(
      guestServiceOrders,
      eq(guestServiceOrders.id, guestServiceFulfilments.orderId),
    )
    .leftJoin(
      guestServices,
      eq(guestServices.id, guestServiceOrders.serviceId),
    )
    .leftJoin(
      serviceVendors,
      eq(serviceVendors.id, guestServiceFulfilments.vendorId),
    )
    .leftJoin(villas, eq(villas.id, guestServiceOrders.villaId))
    .leftJoin(
      serviceFulfilmentFinanceLinks,
      eq(serviceFulfilmentFinanceLinks.fulfilmentId, guestServiceFulfilments.id),
    )
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(guestServiceFulfilments.createdAt))
    .limit(opts?.limit ?? 200);
  return rows.map((r) => ({
    fulfilment: r.fulfilment,
    order: r.order ?? null,
    service: r.service ?? null,
    vendor: r.vendor ?? null,
    villa: r.villa ?? null,
    income: r.income ?? null,
  }));
}

export interface FulfilmentDetail extends FulfilmentRow {
  events: ServiceFulfilmentEvent[];
  invoices: ServiceVendorInvoice[];
  ratings: GuestServiceRating[];
  financeLink: typeof serviceFulfilmentFinanceLinks.$inferSelect | null;
  selectedOptionLabel: string | null;
}

export async function getGuestServiceFulfilmentById(
  id: string,
  organizationId: string | null = null,
): Promise<FulfilmentDetail | null> {
  const db = getDb();
  if (!db) return null;
  const [base] = await db
    .select({
      fulfilment: guestServiceFulfilments,
      order: guestServiceOrders,
      service: guestServices,
      vendor: serviceVendors,
      villa: villas,
    })
    .from(guestServiceFulfilments)
    .leftJoin(
      guestServiceOrders,
      eq(guestServiceOrders.id, guestServiceFulfilments.orderId),
    )
    .leftJoin(
      guestServices,
      eq(guestServices.id, guestServiceOrders.serviceId),
    )
    .leftJoin(
      serviceVendors,
      eq(serviceVendors.id, guestServiceFulfilments.vendorId),
    )
    .leftJoin(villas, eq(villas.id, guestServiceOrders.villaId))
    .where(
      and(
        eq(guestServiceFulfilments.id, id),
        organizationId
          ? eq(guestServiceFulfilments.organizationId, organizationId)
          : undefined,
      ),
    )
    .limit(1);
  if (!base) return null;
  const [events, invoices, ratings, financeLinkRow, optionLabel] =
    await Promise.all([
      db
        .select()
        .from(serviceFulfilmentEvents)
        .where(eq(serviceFulfilmentEvents.fulfilmentId, id))
        .orderBy(desc(serviceFulfilmentEvents.createdAt))
        .limit(200),
      db
        .select()
        .from(serviceVendorInvoices)
        .where(eq(serviceVendorInvoices.fulfilmentId, id)),
      db
        .select()
        .from(guestServiceRatings)
        .where(eq(guestServiceRatings.fulfilmentId, id)),
      db
        .select()
        .from(serviceFulfilmentFinanceLinks)
        .where(eq(serviceFulfilmentFinanceLinks.fulfilmentId, id))
        .limit(1),
      base.order?.selectedOptionId
        ? db
            .select({ label: guestServiceOptions.label })
            .from(guestServiceOptions)
            .where(eq(guestServiceOptions.id, base.order.selectedOptionId))
            .limit(1)
        : Promise.resolve([] as { label: string }[]),
    ]);
  return {
    fulfilment: base.fulfilment,
    order: base.order ?? null,
    service: base.service ?? null,
    vendor: base.vendor ?? null,
    villa: base.villa ?? null,
    events,
    invoices,
    ratings,
    financeLink: financeLinkRow[0] ?? null,
    selectedOptionLabel: optionLabel[0]?.label ?? null,
  };
}

export async function getFulfilmentForGuestOrder(
  orderId: string,
): Promise<GuestServiceFulfilment | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const [row] = await db
    .select()
    .from(guestServiceFulfilments)
    .where(
      and(
        eq(guestServiceFulfilments.orderId, orderId),
        eq(guestServiceFulfilments.organizationId, organizationId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listFulfilmentEvents(
  fulfilmentId: string,
  limit = 200,
): Promise<ServiceFulfilmentEvent[]> {
  const db = getDb();
  if (!db) return [];
  // TENANCY: events.organization_id is nullable (0153 backfill), so anchor org
  // through the parent fulfilment (NOT NULL-trusted by sibling readers) rather
  // than the event's own column. A foreign fulfilmentId then yields no rows.
  const organizationId = await requireOrgId();
  const rows = await db
    .select({ event: serviceFulfilmentEvents })
    .from(serviceFulfilmentEvents)
    .innerJoin(
      guestServiceFulfilments,
      eq(guestServiceFulfilments.id, serviceFulfilmentEvents.fulfilmentId),
    )
    .where(
      and(
        eq(serviceFulfilmentEvents.fulfilmentId, fulfilmentId),
        eq(guestServiceFulfilments.organizationId, organizationId),
      ),
    )
    .orderBy(desc(serviceFulfilmentEvents.createdAt))
    .limit(limit);
  return rows.map((r) => r.event);
}

export interface VendorInvoiceRow {
  invoice: ServiceVendorInvoice;
  vendor: ServiceVendor | null;
  fulfilment: GuestServiceFulfilment | null;
  serviceName: string | null;
}

export async function listVendorInvoices(opts?: {
  status?: ServiceVendorInvoice["invoiceStatus"];
  vendorId?: string;
  limit?: number;
}): Promise<VendorInvoiceRow[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const filters: ReturnType<typeof eq>[] = [
    eq(serviceVendorInvoices.organizationId, organizationId),
  ];
  if (opts?.status)
    filters.push(eq(serviceVendorInvoices.invoiceStatus, opts.status));
  if (opts?.vendorId)
    filters.push(eq(serviceVendorInvoices.vendorId, opts.vendorId));
  const rows = await db
    .select({
      invoice: serviceVendorInvoices,
      vendor: serviceVendors,
      fulfilment: guestServiceFulfilments,
      serviceName: guestServices.name,
    })
    .from(serviceVendorInvoices)
    .leftJoin(
      serviceVendors,
      eq(serviceVendors.id, serviceVendorInvoices.vendorId),
    )
    .leftJoin(
      guestServiceFulfilments,
      eq(guestServiceFulfilments.id, serviceVendorInvoices.fulfilmentId),
    )
    .leftJoin(guestServiceOrders, eq(guestServiceOrders.id, guestServiceFulfilments.orderId))
    .leftJoin(guestServices, eq(guestServices.id, guestServiceOrders.serviceId))
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(serviceVendorInvoices.createdAt))
    .limit(opts?.limit ?? 200);
  return rows.map((r) => ({
    invoice: r.invoice,
    vendor: r.vendor ?? null,
    fulfilment: r.fulfilment ?? null,
    serviceName: r.serviceName ?? null,
  }));
}

export interface RatingRow {
  rating: GuestServiceRating;
  vendorName: string | null;
  serviceName: string | null;
}

export async function listGuestServiceRatings(opts?: {
  vendorId?: string;
  status?: GuestServiceRating["status"];
  limit?: number;
}): Promise<RatingRow[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const filters: ReturnType<typeof eq>[] = [
    eq(guestServiceRatings.organizationId, organizationId),
  ];
  if (opts?.vendorId)
    filters.push(eq(guestServiceRatings.vendorId, opts.vendorId));
  if (opts?.status)
    filters.push(eq(guestServiceRatings.status, opts.status));
  return db
    .select({ rating: guestServiceRatings, vendorName: serviceVendors.displayName, serviceName: guestServices.name })
    .from(guestServiceRatings)
    .leftJoin(serviceVendors, eq(serviceVendors.id, guestServiceRatings.vendorId))
    .leftJoin(guestServiceOrders, eq(guestServiceOrders.id, guestServiceRatings.orderId))
    .leftJoin(guestServices, eq(guestServices.id, guestServiceOrders.serviceId))
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(guestServiceRatings.createdAt))
    .limit(opts?.limit ?? 200);
}

export interface VendorTokenContext {
  token: ServiceVendorToken;
  fulfilment: GuestServiceFulfilment;
}

export async function getFulfilmentByVendorToken(
  rawToken: string,
): Promise<VendorTokenContext | null> {
  const db = getDb();
  if (!db) return null;
  const tokenHash = hashVendorToken(rawToken);
  const [token] = await db
    .select()
    .from(serviceVendorTokens)
    .where(
      and(
        eq(serviceVendorTokens.tokenHash, tokenHash),
        eq(serviceVendorTokens.status, "active"),
      ),
    )
    .limit(1);
  // The link stops working on its last day, also for reading.
  if (!token || token.expiresAt.getTime() <= Date.now()) return null;
  const [fulfilment] = await db
    .select()
    .from(guestServiceFulfilments)
    .where(eq(guestServiceFulfilments.id, token.fulfilmentId))
    .limit(1);
  if (!fulfilment) return null;
  return { token, fulfilment };
}

export async function listFulfilmentsForBooking(
  bookingId: string,
): Promise<FulfilmentRow[]> {
  const db = getDb();
  if (!db) return [];
  // TENANCY: scope to the caller's org via the fulfilment's org column
  // (sibling readers trust it) so a foreign bookingId yields nothing.
  const organizationId = await requireOrgId();
  const rows = await db
    .select({
      fulfilment: guestServiceFulfilments,
      order: guestServiceOrders,
      service: guestServices,
      vendor: serviceVendors,
      villa: villas,
    })
    .from(guestServiceFulfilments)
    .innerJoin(
      guestServiceOrders,
      eq(guestServiceOrders.id, guestServiceFulfilments.orderId),
    )
    .leftJoin(
      guestServices,
      eq(guestServices.id, guestServiceOrders.serviceId),
    )
    .leftJoin(
      serviceVendors,
      eq(serviceVendors.id, guestServiceFulfilments.vendorId),
    )
    .leftJoin(villas, eq(villas.id, guestServiceOrders.villaId))
    .where(
      and(
        eq(guestServiceOrders.bookingId, bookingId),
        eq(guestServiceFulfilments.organizationId, organizationId),
      ),
    )
    .orderBy(desc(guestServiceFulfilments.createdAt));
  return rows.map((r) => ({
    fulfilment: r.fulfilment,
    order: r.order,
    service: r.service ?? null,
    vendor: r.vendor ?? null,
    villa: r.villa ?? null,
  }));
}

export async function listFulfilmentsForStayToken(
  stayTokenId: string,
): Promise<FulfilmentRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select({
      fulfilment: guestServiceFulfilments,
      order: guestServiceOrders,
      service: guestServices,
      vendor: serviceVendors,
      villa: villas,
    })
    .from(guestServiceFulfilments)
    .innerJoin(
      guestServiceOrders,
      eq(guestServiceOrders.id, guestServiceFulfilments.orderId),
    )
    .leftJoin(
      guestServices,
      eq(guestServices.id, guestServiceOrders.serviceId),
    )
    .leftJoin(
      serviceVendors,
      eq(serviceVendors.id, guestServiceFulfilments.vendorId),
    )
    .leftJoin(villas, eq(villas.id, guestServiceOrders.villaId))
    .where(eq(guestServiceOrders.guestStayTokenId, stayTokenId))
    .orderBy(desc(guestServiceFulfilments.createdAt));
  return rows.map((r) => ({
    fulfilment: r.fulfilment,
    order: r.order,
    service: r.service ?? null,
    vendor: r.vendor ?? null,
    villa: r.villa ?? null,
  }));
}

export async function listPendingFulfilments(
  limit = 100,
): Promise<FulfilmentRow[]> {
  return listGuestServiceFulfilments({
    status: undefined,
    limit,
  }).then((rows) =>
    rows.filter((r) =>
      ["new", "triage", "awaiting_vendor"].includes(r.fulfilment.status),
    ),
  );
}

export interface FulfilmentMetrics {
  newCount: number;
  triageCount: number;
  awaitingVendorCount: number;
  scheduledTodayCount: number;
  failedCount: number;
  cancelledCount: number;
  unbridgedCompletedCount: number;
  /** Our part of the finished jobs, one sum for each currency. */
  margins: { currency: string; minor: bigint }[];
}

export async function getFulfilmentMetrics(
  now: Date = new Date(),
): Promise<FulfilmentMetrics> {
  const db = getDb();
  if (!db) {
    return {
      newCount: 0,
      triageCount: 0,
      awaitingVendorCount: 0,
      scheduledTodayCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      unbridgedCompletedCount: 0,
      margins: [],
    };
  }
  const organizationId = await requireOrgId();
  const today = baliDate(now);
  const startOfDay = new Date(`${today}T00:00:00.000+08:00`);
  const endOfDay = new Date(`${today}T23:59:59.999+08:00`);

  const statusCounts = await db
    .select({
      status: guestServiceFulfilments.status,
      count: sql<number>`count(*)::int`,
    })
    .from(guestServiceFulfilments)
    .where(eq(guestServiceFulfilments.organizationId, organizationId))
    .groupBy(guestServiceFulfilments.status);

  const [{ count: scheduledTodayCount = 0 } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(guestServiceFulfilments)
    .where(
      and(
        eq(guestServiceFulfilments.organizationId, organizationId),
        eq(guestServiceFulfilments.status, "scheduled"),
        sql`${guestServiceFulfilments.scheduledFor} >= ${startOfDay.toISOString()}`,
        sql`${guestServiceFulfilments.scheduledFor} <= ${endOfDay.toISOString()}`,
      ),
    );

  const [{ count: unbridgedCount = 0 } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(guestServiceFulfilments)
    .leftJoin(
      serviceFulfilmentFinanceLinks,
      eq(
        serviceFulfilmentFinanceLinks.fulfilmentId,
        guestServiceFulfilments.id,
      ),
    )
    .where(
      and(
        eq(guestServiceFulfilments.organizationId, organizationId),
        eq(guestServiceFulfilments.status, "completed"),
        isNull(serviceFulfilmentFinanceLinks.id),
      ),
    );

  const marginRows = await db
    .select({
      marginMinor: guestServiceFulfilments.marginMinor,
      currency: guestServiceFulfilments.currency,
    })
    .from(guestServiceFulfilments)
    .where(
      and(
        eq(guestServiceFulfilments.status, "completed"),
        eq(guestServiceFulfilments.organizationId, organizationId),
      ),
    );
  const margins = new Map<string, bigint>();
  for (const r of marginRows) {
    if (r.marginMinor != null) margins.set(r.currency, (margins.get(r.currency) ?? 0n) + r.marginMinor);
  }

  const byStatus = (k: string) =>
    statusCounts.find((c) => c.status === k)?.count ?? 0;

  return {
    newCount: byStatus("new"),
    triageCount: byStatus("triage"),
    awaitingVendorCount: byStatus("awaiting_vendor"),
    scheduledTodayCount,
    failedCount: byStatus("failed"),
    cancelledCount: byStatus("cancelled"),
    unbridgedCompletedCount: unbridgedCount,
    margins: [...margins].map(([currency, minor]) => ({ currency, minor })),
  };
}

/** Reserved for forthcoming filters. */
export const __reserved = { inArray };

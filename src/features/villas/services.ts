import "server-only";

import { and, asc, eq, gt, gte, inArray, isNotNull, lt, lte, or } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { villas, projects } from "@/lib/db/schema/projects";
import { bookings, guests } from "@/lib/db/schema/bookings";
import { baliDate } from "@/lib/stay-dates";
import { mockVillas } from "@/lib/mock/villas";
import type { VillaStatus } from "@/components/ui/status-pill";
import type { WithSource } from "@/features/types";
import { readCoordinates, type LatLng } from "./geo";

export interface VillaListItem {
  id: string;
  unitCode: string;
  slug: string;
  name: string | null;
  projectId: string;
  projectName: string;
  projectSlug: string;
  status: VillaStatus;
  bedrooms: number;
  managementModel: "individual" | "pooled" | "hybrid";
  currentNightlyRateUsd: number | null;
  ownerVisible: boolean;
  builtAreaSqm: number | null;
}

export interface VillaDetail extends VillaListItem {
  bathrooms: number | null;
  landAreaSqm: number | null;
  poolAreaSqm: number | null;
  viewType: string | null;
  coordinates: LatLng | null;
  createdAt: string;
  updatedAt: string;
}

function toNumber(v: string | null): number | null {
  return v === null ? null : Number(v);
}

function fromMock(): WithSource<VillaListItem>[] {
  return mockVillas.map((v) => ({
    source: "mock",
    id: v.id,
    unitCode: v.code,
    slug: v.id,
    name: v.name,
    projectId: v.projectId,
    projectName: v.project,
    projectSlug: v.projectId,
    status: v.status,
    bedrooms: v.bedrooms,
    managementModel:
      v.projectId === "enso-villas"
        ? "pooled"
        : v.projectId === "ahau-gardens"
          ? "individual"
          : "hybrid",
    currentNightlyRateUsd: Math.round(v.adr / 100_000_000),
    ownerVisible: true,
    builtAreaSqm: null,
  }));
}

export async function listVillas(opts?: { projectId?: string }): Promise<WithSource<VillaListItem>[]> {
  const db = getDb();
  if (!db) {
    const list = fromMock();
    return opts?.projectId ? list.filter((v) => v.projectId === opts.projectId) : list;
  }

  // TENANCY: villas have no org column — they belong to an org transitively
  // via their project. Scope to the caller's org through projects.org_id so a
  // tenant never sees another org's (or leftover demo) villas. Mirrors the
  // listProjects() scoping pattern.
  const organizationId = await requireOrgId();

  const rows = await db
    .select({
      id: villas.id,
      unitCode: villas.unitCode,
      slug: villas.slug,
      name: villas.name,
      projectId: villas.projectId,
      projectName: projects.name,
      projectSlug: projects.slug,
      status: villas.status,
      bedrooms: villas.bedrooms,
      managementModel: villas.managementModel,
      rate: villas.currentNightlyRateUsd,
      ownerVisible: villas.ownerVisible,
      builtAreaSqm: villas.builtAreaSqm,
    })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(asc(projects.name), asc(villas.unitCode));

  const filtered = opts?.projectId ? rows.filter((r) => r.projectId === opts.projectId) : rows;

  return filtered.map((r) => ({
    source: "db",
    id: r.id,
    unitCode: r.unitCode,
    slug: r.slug,
    name: r.name,
    projectId: r.projectId,
    projectName: r.projectName,
    projectSlug: r.projectSlug,
    status: r.status as VillaStatus,
    bedrooms: r.bedrooms,
    managementModel: r.managementModel as VillaListItem["managementModel"],
    currentNightlyRateUsd: toNumber(r.rate),
    ownerVisible: r.ownerVisible,
    builtAreaSqm: toNumber(r.builtAreaSqm),
  }));
}

export async function getVillaById(id: string): Promise<WithSource<VillaDetail> | null> {
  const db = getDb();
  if (!db) {
    const v = mockVillas.find((m) => m.id === id);
    if (!v) return null;
    return {
      source: "mock",
      id: v.id,
      unitCode: v.code,
      slug: v.id,
      name: v.name,
      projectId: v.projectId,
      projectName: v.project,
      projectSlug: v.projectId,
      status: v.status,
      bedrooms: v.bedrooms,
      managementModel:
        v.projectId === "enso-villas"
          ? "pooled"
          : v.projectId === "ahau-gardens"
            ? "individual"
            : "hybrid",
      currentNightlyRateUsd: Math.round(v.adr / 100_000_000),
      ownerVisible: true,
      bathrooms: null,
      builtAreaSqm: null,
      landAreaSqm: null,
      poolAreaSqm: null,
      viewType: null,
      coordinates: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  // TENANCY: AND the villa id with the caller's org (via project) so a
  // cross-org villa id reads as not-found instead of leaking the record.
  const organizationId = await requireOrgId();
  const [r] = await db
    .select({
      v: villas,
      pName: projects.name,
      pSlug: projects.slug,
    })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, id), eq(projects.organizationId, organizationId)))
    .limit(1);

  if (!r) return null;
  return {
    source: "db",
    id: r.v.id,
    unitCode: r.v.unitCode,
    slug: r.v.slug,
    name: r.v.name,
    projectId: r.v.projectId,
    projectName: r.pName,
    projectSlug: r.pSlug,
    status: r.v.status as VillaStatus,
    bedrooms: r.v.bedrooms,
    managementModel: r.v.managementModel as VillaDetail["managementModel"],
    currentNightlyRateUsd: toNumber(r.v.currentNightlyRateUsd),
    ownerVisible: r.v.ownerVisible,
    bathrooms: toNumber(r.v.bathrooms),
    builtAreaSqm: toNumber(r.v.builtAreaSqm),
    landAreaSqm: toNumber(r.v.landAreaSqm),
    poolAreaSqm: toNumber(r.v.poolAreaSqm),
    viewType: r.v.viewType,
    coordinates: readCoordinates(r.v.coordinates),
    createdAt: r.v.createdAt.toISOString(),
    updatedAt: r.v.updatedAt.toISOString(),
  };
}

/** The stay going on now and the next ones in one villa of the caller's company. */
export async function listVillaStays(villaId: string, limit = 5) {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  return db
    .select({ id: bookings.id, checkIn: bookings.checkIn, checkOut: bookings.checkOut, nights: bookings.nights, guest: guests.fullName })
    .from(bookings)
    .leftJoin(guests, and(eq(guests.id, bookings.guestId), eq(guests.organizationId, organizationId)))
    .where(and(eq(bookings.villaId, villaId), eq(bookings.organizationId, organizationId), gte(bookings.checkOut, baliDate()), inArray(bookings.status, ["tentative", "confirmed", "checked_in"])))
    .orderBy(asc(bookings.checkIn))
    .limit(limit);
}

/**
 * Villas with guests inside now. The state saved on the villa is changed by
 * hand and can lag behind: a stay that has started says more than "available".
 */
export async function villasWithGuests(): Promise<Set<string>> {
  const db = getDb();
  if (!db) return new Set();
  const organizationId = await requireOrgId();
  const today = baliDate();
  const rows = await db
    .selectDistinct({ villaId: bookings.villaId })
    .from(bookings)
    .where(
      and(
        eq(bookings.organizationId, organizationId),
        isNotNull(bookings.villaId),
        lte(bookings.checkIn, today),
        gt(bookings.checkOut, today),
        or(eq(bookings.status, "checked_in"), and(eq(bookings.status, "confirmed"), lt(bookings.checkIn, today))),
      ),
    );
  return new Set(rows.map((r) => r.villaId!));
}

/** The state to show: a stay going on wins over "available" and "ready". */
export function shownState(villa: { id: string; status: VillaStatus }, withGuests: Set<string>): VillaStatus {
  return withGuests.has(villa.id) && (villa.status === "available" || villa.status === "ready") ? "occupied" : villa.status;
}

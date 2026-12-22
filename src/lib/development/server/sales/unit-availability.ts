import "server-only";

import { sql } from "drizzle-orm";
import { orgOfVilla, ownedRow } from "@/lib/tenancy/row-owner";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  resolveUnitState,
  type StoredFacts,
  type UnitFacts,
  type UnitStateResolution,
} from "@/lib/development/sales/unit-availability-pure";

/**
 * THE single reader of a unit's sale availability. Every surface that needs to
 * know whether a unit can be sold (unit board, offer links, sales cabinet,
 * reservation guard, consistency report) calls this; the precedence lives in
 * unit-availability-pure.ts. Units are scoped through villas → projects.organization_id
 * and contracts are additionally filtered by contract_groups.organization_id.
 */

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}

export interface UnitAvailability extends UnitStateResolution {
  villaId: string;
  projectId: string;
  projectName: string;
  unitCode: string;
  label: string;
  contractStatus: string | null;
  reservationStatus: string | null;
  /** Stored board/record facts, used by the consistency report. */
  stored: StoredFacts;
}

export interface UnitAvailabilityScope {
  unitIds?: string[];
  projectId?: string | null;
}

interface Row {
  id: string;
  project_id: string;
  project_name: string;
  unit_code: string;
  name: string | null;
  villa_status: string | null;
  release_status: string | null;
  hold_until: string | null;
  held_by: string | null;
  contract_id: string | null;
  contract_status: string | null;
  contract_buyer: string | null;
  reservation_id: string | null;
  reservation_status: string | null;
  reservation_expires_at: string | null;
  reservation_buyer: string | null;
  assignment_handed_over: boolean;
  construction_handed_over: boolean;
  residual_status: string | null;
  assignment_status: string | null;
  active_offers: number;
}

/**
 * Resolve the canonical availability of units in one org.
 * Pass `unitIds` (any not in the org are silently absent from the result) and/or `projectId`.
 * With neither, every unit of the org is returned (capped at 5000).
 */
export async function getUnitAvailability(
  organizationId: string,
  scope: UnitAvailabilityScope = {},
  now: Date = new Date(),
): Promise<UnitAvailability[]> {
  if (scope.unitIds && scope.unitIds.length === 0) return [];
  const rows = rowsOf<Row>(
    await db().execute(sql`
      SELECT v.id, p.id AS project_id, p.name AS project_name, v.unit_code, v.name,
             v.status AS villa_status,
             c.release_status, c.hold_until::text AS hold_until, c.held_by::text AS held_by,
             g.id AS contract_id, g.status AS contract_status, gc.full_name AS contract_buyer,
             r.id AS reservation_id, r.status AS reservation_status,
             r.expires_at::text AS reservation_expires_at, rc.full_name AS reservation_buyer,
             EXISTS (SELECT 1 FROM buyer_unit_assignments a
                      WHERE a.unit_id = v.id AND a.organization_id = ${organizationId}
                        AND a.status = 'handed_over') AS assignment_handed_over,
             (m.construction_status = 'handed_over') AS construction_handed_over,
             ri.status AS residual_status,
             ba.status AS assignment_status,
             COALESCE(o.active, 0)::int AS active_offers
        FROM villas v
        JOIN projects p ON p.id = v.project_id
        LEFT JOIN unit_development_meta m ON m.villa_id = v.id
        LEFT JOIN unit_sales_controls c ON c.villa_id = v.id AND c.organization_id = ${organizationId}
        LEFT JOIN LATERAL (
          SELECT id, status, expires_at, contact_id FROM reservations
           WHERE villa_id = v.id AND status IN ('pending_payment','active')
           ORDER BY created_at DESC LIMIT 1) r ON true
        LEFT JOIN contacts rc ON rc.id = r.contact_id
        LEFT JOIN LATERAL (
          SELECT id, status, contact_id FROM contract_groups
           WHERE villa_id = v.id AND organization_id = ${organizationId}
             AND status IN ('pending_signature','partial_signed','fully_signed','in_payment','completed')
           ORDER BY created_at DESC LIMIT 1) g ON true
        LEFT JOIN contacts gc ON gc.id = g.contact_id
        LEFT JOIN LATERAL (
          SELECT status FROM residual_inventory_units
           WHERE unit_id = v.id AND ${ownedRow(sql`organization_id`, organizationId, orgOfVilla(sql`unit_id`))}
           ORDER BY updated_at DESC LIMIT 1) ri ON true
        LEFT JOIN LATERAL (
          SELECT status FROM buyer_unit_assignments
           WHERE unit_id = v.id AND organization_id = ${organizationId} AND status <> 'cancelled'
           ORDER BY updated_at DESC LIMIT 1) ba ON true
        LEFT JOIN LATERAL (
          SELECT count(*) FILTER (WHERE revoked_at IS NULL AND valid_until > now()) AS active
            FROM sales_offers WHERE villa_id = v.id AND organization_id = ${organizationId}) o ON true
       WHERE p.organization_id = ${organizationId}
         ${scope.projectId ? sql`AND p.id = ${scope.projectId}` : sql``}
         ${scope.unitIds ? sql`AND v.id IN (${sql.join(scope.unitIds.map((id) => sql`${id}`), sql`, `)})` : sql``}
       ORDER BY p.name, v.unit_code, v.name
       LIMIT 5000`),
  );

  return rows.map((r) => {
    const facts: UnitFacts = {
      villaStatus: r.villa_status,
      contract: r.contract_id ? { id: r.contract_id, status: r.contract_status!, buyerName: r.contract_buyer } : null,
      reservation: r.reservation_id
        ? { id: r.reservation_id, status: r.reservation_status!, expiresAt: r.reservation_expires_at, buyerName: r.reservation_buyer }
        : null,
      releaseStatus: r.release_status,
      holdUntil: r.hold_until,
      holdBy: r.held_by,
      assignmentHandedOver: r.assignment_handed_over,
      constructionHandedOver: r.construction_handed_over === true,
      residualStatus: r.residual_status,
    };
    const res = resolveUnitState(facts, now);
    const staleExpired =
      r.reservation_status === "pending_payment" &&
      r.reservation_expires_at != null &&
      new Date(r.reservation_expires_at) <= now;
    return {
      ...res,
      villaId: r.id,
      projectId: r.project_id,
      projectName: r.project_name,
      unitCode: r.unit_code,
      label: r.name ? `${r.name} · ${r.unit_code}` : r.unit_code,
      contractStatus: r.contract_status,
      reservationStatus: r.reservation_status,
      stored: {
        holdActive: r.hold_until != null && new Date(r.hold_until) > now,
        releaseStatus: r.release_status,
        assignmentStatus: r.assignment_status,
        villaStatus: r.villa_status,
        reservationStaleExpired: staleExpired,
        activeOffers: r.active_offers,
      },
    };
  });
}

/** Convenience for a single unit; null when it is not in the org. */
export async function getUnitAvailabilityOne(organizationId: string, villaId: string): Promise<UnitAvailability | null> {
  return (await getUnitAvailability(organizationId, { unitIds: [villaId] }))[0] ?? null;
}

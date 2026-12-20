import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  deriveUnitSaleStatus,
  type SchemeMilestoneInput,
  type UnitSaleStatus,
} from "@/lib/development/sales/unit-board-pure";

/**
 * Unit board + offer reads. Every staff query takes the caller's org and
 * scopes units through villas → projects.organization_id. The public offer
 * read is keyed by an unguessable token and returns only what the offer page
 * shows (no buyer/contact data from other records).
 */

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}

/**
 * Price shown on the board: latest price snapshot, else the unit's current
 * market price when it is in USD. NULL = not priced yet.
 */
const PRICE_SQL = sql`COALESCE(
  (SELECT s.price_usd_minor FROM unit_price_snapshots s
    WHERE s.villa_id = v.id ORDER BY s.snapshot_date DESC LIMIT 1),
  CASE WHEN m.current_market_currency = 'USD' THEN m.current_market_price_minor END
)`;

export interface BoardProject {
  id: string;
  name: string;
  units: number;
}

export async function listBoardProjects(organizationId: string): Promise<BoardProject[]> {
  return rowsOf<BoardProject>(
    await db().execute(sql`
      SELECT p.id, p.name, count(v.id)::int AS units
        FROM projects p
        JOIN villas v ON v.project_id = p.id
       WHERE p.organization_id = ${organizationId}
       GROUP BY p.id, p.name
       ORDER BY p.name`),
  );
}

export interface BoardUnit {
  id: string;
  name: string | null;
  unitCode: string;
  projectId: string;
  projectName: string;
  unitType: string | null;
  bedrooms: number | null;
  builtAreaSqm: number | null;
  landAreaSqm: number | null;
  constructionStatus: string | null;
  priceUsdMinor: number | null;
  status: UnitSaleStatus;
  holdUntil: string | null;
  holdNote: string | null;
  buyerName: string | null;
  activeOffers: number;
  offerViews: number;
}

export async function getUnitBoard(organizationId: string, projectId: string | null): Promise<BoardUnit[]> {
  const rows = rowsOf<{
    id: string;
    name: string | null;
    unit_code: string;
    project_id: string;
    project_name: string;
    unit_type: string | null;
    bedrooms: number | null;
    built_area_sqm: string | null;
    land_area_sqm: string | null;
    construction_status: string | null;
    price_usd_minor: string | null;
    release_status: string | null;
    hold_until: string | null;
    hold_note: string | null;
    reservation_status: string | null;
    reservation_expires_at: string | null;
    contract_status: string | null;
    buyer_name: string | null;
    active_offers: number;
    offer_views: number;
  }>(
    await db().execute(sql`
      SELECT v.id, v.name, v.unit_code, p.id AS project_id, p.name AS project_name,
             ut.name AS unit_type, v.bedrooms,
             COALESCE(m.override_building_area_sqm, v.built_area_sqm)::text AS built_area_sqm,
             COALESCE(m.override_plot_area_sqm, v.land_area_sqm)::text AS land_area_sqm,
             m.construction_status,
             (${PRICE_SQL})::text AS price_usd_minor,
             c.release_status, c.hold_until::text AS hold_until, c.hold_note,
             r.status AS reservation_status, r.expires_at::text AS reservation_expires_at,
             g.status AS contract_status,
             COALESCE(gc.full_name, rc.full_name) AS buyer_name,
             COALESCE(o.active, 0)::int AS active_offers,
             COALESCE(o.views, 0)::int AS offer_views
        FROM villas v
        JOIN projects p ON p.id = v.project_id
        LEFT JOIN unit_development_meta m ON m.villa_id = v.id
        LEFT JOIN unit_types ut ON ut.id = m.unit_type_id
        LEFT JOIN unit_sales_controls c ON c.villa_id = v.id AND c.organization_id = ${organizationId}
        LEFT JOIN LATERAL (
          SELECT status, expires_at, contact_id FROM reservations
           WHERE villa_id = v.id AND status IN ('pending_payment','active')
           ORDER BY created_at DESC LIMIT 1) r ON true
        LEFT JOIN contacts rc ON rc.id = r.contact_id
        LEFT JOIN LATERAL (
          SELECT status, contact_id FROM contract_groups
           WHERE villa_id = v.id AND organization_id = ${organizationId}
             AND status NOT IN ('draft','cancelled')
           ORDER BY created_at DESC LIMIT 1) g ON true
        LEFT JOIN contacts gc ON gc.id = g.contact_id
        LEFT JOIN LATERAL (
          SELECT count(*) FILTER (WHERE revoked_at IS NULL AND valid_until > now()) AS active,
                 sum(view_count) AS views
            FROM sales_offers WHERE villa_id = v.id AND organization_id = ${organizationId}) o ON true
       WHERE p.organization_id = ${organizationId}
         ${projectId ? sql`AND p.id = ${projectId}` : sql``}
       ORDER BY p.name, v.unit_code, v.name
       LIMIT 1000`),
  );
  const now = new Date();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    unitCode: r.unit_code,
    projectId: r.project_id,
    projectName: r.project_name,
    unitType: r.unit_type,
    bedrooms: r.bedrooms,
    builtAreaSqm: r.built_area_sqm == null ? null : Number(r.built_area_sqm),
    landAreaSqm: r.land_area_sqm == null ? null : Number(r.land_area_sqm),
    constructionStatus: r.construction_status,
    priceUsdMinor: r.price_usd_minor == null ? null : Number(r.price_usd_minor),
    status: deriveUnitSaleStatus({
      contractStatus: r.contract_status,
      reservationStatus: r.reservation_status,
      reservationExpiresAt: r.reservation_expires_at,
      releaseStatus: r.release_status,
      holdUntil: r.hold_until,
      now,
    }),
    holdUntil: r.hold_until,
    holdNote: r.hold_note,
    buyerName: r.buyer_name,
    activeOffers: r.active_offers,
    offerViews: r.offer_views,
  }));
}

export interface SchemeOption {
  id: string;
  name: string;
  projectId: string | null;
}

/** Active payment schemes usable for a project (project-specific + company-wide). */
export async function listSchemesForOrg(organizationId: string): Promise<SchemeOption[]> {
  return rowsOf<{ id: string; name: string; project_id: string | null }>(
    await db().execute(sql`
      SELECT id, name, project_id FROM sales_schemes
       WHERE organization_id = ${organizationId} AND is_active = true
       ORDER BY project_id NULLS LAST, name`),
  ).map((s) => ({ id: s.id, name: s.name, projectId: s.project_id }));
}

export interface OfferRow {
  id: string;
  token: string;
  unitLabel: string;
  projectName: string;
  buyerName: string | null;
  priceUsdMinor: number;
  validUntil: string;
  createdAt: string;
  createdBy: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  state: "active" | "expired" | "revoked";
}

export async function listOffers(organizationId: string, limit = 50): Promise<OfferRow[]> {
  return rowsOf<{
    id: string;
    token: string;
    unit_label: string;
    project_name: string;
    buyer_name: string | null;
    price_usd_minor: string;
    valid_until: string;
    created_at: string;
    created_by: string | null;
    view_count: number;
    last_viewed_at: string | null;
    state: OfferRow["state"];
  }>(
    await db().execute(sql`
      SELECT o.id, o.token, COALESCE(v.name, v.unit_code) || ' · ' || v.unit_code AS unit_label,
             p.name AS project_name, o.buyer_name, o.price_usd_minor::text AS price_usd_minor,
             o.valid_until::text AS valid_until, o.created_at::text AS created_at,
             u.full_name AS created_by, o.view_count, o.last_viewed_at::text AS last_viewed_at,
             CASE WHEN o.revoked_at IS NOT NULL THEN 'revoked'
                  WHEN o.valid_until <= now() THEN 'expired' ELSE 'active' END AS state
        FROM sales_offers o
        JOIN villas v ON v.id = o.villa_id
        JOIN projects p ON p.id = v.project_id
        LEFT JOIN app_users u ON u.id = o.created_by
       WHERE o.organization_id = ${organizationId} AND p.organization_id = ${organizationId}
       ORDER BY o.created_at DESC
       LIMIT ${limit}`),
  ).map((r) => ({
    id: r.id,
    token: r.token,
    unitLabel: r.unit_label,
    projectName: r.project_name,
    buyerName: r.buyer_name,
    priceUsdMinor: Number(r.price_usd_minor),
    validUntil: r.valid_until,
    createdAt: r.created_at,
    createdBy: r.created_by,
    viewCount: r.view_count,
    lastViewedAt: r.last_viewed_at,
    state: r.state,
  }));
}

// ── Public offer page ──────────────────────────────────────────────────────

export interface PublicOffer {
  state: "active" | "expired" | "revoked" | "unavailable";
  orgName: string;
  projectName: string;
  projectLocation: string | null;
  heroImageUrl: string | null;
  unit: {
    label: string;
    unitCode: string;
    unitType: string | null;
    bedrooms: number | null;
    bathrooms: number | null;
    builtAreaSqm: number | null;
    landAreaSqm: number | null;
    viewType: string | null;
    constructionStatus: string | null;
    constructionProgress: number | null;
  };
  priceUsdMinor: number;
  validUntil: string;
  buyerName: string | null;
  note: string | null;
  seller: { name: string | null; email: string | null; whatsapp: string | null };
  schemes: Array<{ id: string; name: string; description: string | null; milestones: SchemeMilestoneInput[] }>;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

/** Load an offer by its link token and count the view. */
export async function getPublicOffer(token: string): Promise<PublicOffer | null> {
  if (!TOKEN_RE.test(token)) return null;
  const [o] = rowsOf<{
    id: string;
    organization_id: string;
    villa_id: string;
    price_usd_minor: string;
    scheme_ids: string[];
    buyer_name: string | null;
    note: string | null;
    valid_until: string;
    revoked_at: string | null;
    expired: boolean;
    org_name: string;
    project_name: string;
    project_location: string | null;
    hero_image_url: string | null;
    unit_name: string | null;
    unit_code: string;
    unit_type: string | null;
    bedrooms: number | null;
    bathrooms: number | null;
    built_area_sqm: string | null;
    land_area_sqm: string | null;
    view_type: string | null;
    construction_status: string | null;
    construction_progress: string | null;
    seller_name: string | null;
    seller_email: string | null;
    seller_whatsapp: string | null;
  }>(
    await db().execute(sql`
      SELECT o.id, o.organization_id, o.villa_id, o.price_usd_minor::text AS price_usd_minor,
             o.scheme_ids, o.buyer_name, o.note, o.valid_until::text AS valid_until,
             o.revoked_at::text AS revoked_at, (o.valid_until <= now()) AS expired,
             COALESCE(org.display_name, org.name) AS org_name,
             p.name AS project_name, p.location AS project_location, p.hero_image_url,
             v.name AS unit_name, v.unit_code, ut.name AS unit_type, v.bedrooms, v.bathrooms,
             COALESCE(m.override_building_area_sqm, v.built_area_sqm)::text AS built_area_sqm,
             COALESCE(m.override_plot_area_sqm, v.land_area_sqm)::text AS land_area_sqm,
             v.view_type, m.construction_status,
             m.construction_progress_percent::text AS construction_progress,
             u.full_name AS seller_name, u.email AS seller_email,
             COALESCE(u.whatsapp_phone, u.phone) AS seller_whatsapp
        FROM sales_offers o
        JOIN villas v ON v.id = o.villa_id
        JOIN projects p ON p.id = v.project_id AND p.organization_id = o.organization_id
        JOIN organizations org ON org.id = o.organization_id
        LEFT JOIN unit_development_meta m ON m.villa_id = v.id
        LEFT JOIN unit_types ut ON ut.id = m.unit_type_id
        LEFT JOIN app_users u ON u.id = o.created_by
       WHERE o.token = ${token}`),
  );
  if (!o) return null;

  // Is the unit still on the market? (another buyer may have reserved it)
  const [avail] = rowsOf<{ taken: boolean }>(
    await db().execute(sql`
      SELECT EXISTS (SELECT 1 FROM reservations WHERE villa_id = ${o.villa_id}
                       AND (status = 'active' OR (status = 'pending_payment' AND (expires_at IS NULL OR expires_at > now()))))
          OR EXISTS (SELECT 1 FROM contract_groups WHERE villa_id = ${o.villa_id}
                       AND organization_id = ${o.organization_id}
                       AND status NOT IN ('draft','cancelled'))
          OR EXISTS (SELECT 1 FROM unit_sales_controls WHERE villa_id = ${o.villa_id}
                       AND release_status = 'not_released') AS taken`),
  );

  const schemeIds = o.scheme_ids ?? [];
  const schemes = schemeIds.length
    ? rowsOf<{
        id: string;
        name: string;
        description: string | null;
        sequence: number | null;
        m_name: string | null;
        trigger_type: string | null;
        trigger_value: string | null;
        collection_percent: string | null;
      }>(
        await db().execute(sql`
          SELECT s.id, s.name, s.description, sm.sequence, sm.name AS m_name, sm.trigger_type,
                 sm.trigger_value::text AS trigger_value, sm.collection_percent::text AS collection_percent
            FROM sales_schemes s
            LEFT JOIN sales_scheme_milestones sm ON sm.sales_scheme_id = s.id
           WHERE s.organization_id = ${o.organization_id}
             AND s.id IN (SELECT unnest(scheme_ids) FROM sales_offers WHERE id = ${o.id})
           ORDER BY s.name, sm.sequence`),
      )
    : [];
  const byId = new Map<string, PublicOffer["schemes"][number]>();
  for (const r of schemes) {
    if (!byId.has(r.id)) byId.set(r.id, { id: r.id, name: r.name, description: r.description, milestones: [] });
    if (r.sequence != null && r.m_name && r.trigger_type && r.collection_percent != null) {
      byId.get(r.id)!.milestones.push({
        sequence: r.sequence,
        name: r.m_name,
        triggerType: r.trigger_type,
        triggerValue: r.trigger_value,
        collectionPercent: r.collection_percent,
      });
    }
  }
  // Keep the order the seller picked.
  const orderedSchemes = schemeIds.map((id) => byId.get(id)).filter((s): s is NonNullable<typeof s> => !!s);

  const state: PublicOffer["state"] = o.revoked_at
    ? "revoked"
    : o.expired
      ? "expired"
      : avail?.taken
        ? "unavailable"
        : "active";

  if (state === "active") {
    void db()
      .execute(sql`
        UPDATE sales_offers SET view_count = view_count + 1, last_viewed_at = now(),
               first_viewed_at = COALESCE(first_viewed_at, now())
         WHERE id = ${o.id}`)
      .catch(() => undefined);
  }

  return {
    state,
    orgName: o.org_name,
    projectName: o.project_name,
    projectLocation: o.project_location,
    heroImageUrl: o.hero_image_url,
    unit: {
      label: o.unit_name ?? o.unit_code,
      unitCode: o.unit_code,
      unitType: o.unit_type,
      bedrooms: o.bedrooms,
      bathrooms: o.bathrooms,
      builtAreaSqm: o.built_area_sqm == null ? null : Number(o.built_area_sqm),
      landAreaSqm: o.land_area_sqm == null ? null : Number(o.land_area_sqm),
      viewType: o.view_type,
      constructionStatus: o.construction_status,
      constructionProgress: o.construction_progress == null ? null : Number(o.construction_progress),
    },
    priceUsdMinor: Number(o.price_usd_minor),
    validUntil: o.valid_until,
    buyerName: o.buyer_name,
    note: o.note,
    seller: { name: o.seller_name, email: o.seller_email, whatsapp: o.seller_whatsapp },
    schemes: orderedSchemes,
  };
}

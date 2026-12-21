import "server-only";

// Server-only reads for buyer selections (NOT "use server": no export here is an RPC).
// Every query is bounded by organization_id; buyer reads additionally prove the
// (buyer, unit) assignment and use the buyer's own org, never a client value.

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { isCategoryLocked, optionAppliesToUnitType, type SelectionStatus } from "@/lib/development/selections/selections-pure";

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}

export interface CatalogOption {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceDeltaUsdMinor: bigint;
  costEstimateUsdMinor: bigint | null;
  leadTimeDays: number | null;
  unitTypeIds: string[];
  isArchived: boolean;
}
export interface CatalogCategory {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  deadline: string | null;
  isArchived: boolean;
  options: CatalogOption[];
}

type CatRow = { id: string; project_id: string; name: string; description: string | null; deadline: string | null; is_archived: boolean };
type OptRow = {
  id: string; category_id: string; name: string; description: string | null; image_url: string | null;
  price_delta_usd_minor: string; cost_estimate_usd_minor: string | null; lead_time_days: number | null;
  unit_type_ids: string[]; is_archived: boolean;
};

function mapOption(o: OptRow): CatalogOption {
  return {
    id: o.id,
    categoryId: o.category_id,
    name: o.name,
    description: o.description,
    imageUrl: o.image_url,
    priceDeltaUsdMinor: BigInt(o.price_delta_usd_minor),
    costEstimateUsdMinor: o.cost_estimate_usd_minor == null ? null : BigInt(o.cost_estimate_usd_minor),
    leadTimeDays: o.lead_time_days,
    unitTypeIds: o.unit_type_ids ?? [],
    isArchived: o.is_archived,
  };
}

export async function listSelectionProjects(orgId: string) {
  return rowsOf<{ id: string; name: string; categories: number; pending: number }>(
    await db().execute(sql`
      SELECT p.id, p.name,
        (SELECT count(*)::int FROM selection_categories c WHERE c.project_id = p.id AND c.organization_id = ${orgId} AND NOT c.is_archived) AS categories,
        (SELECT count(*)::int FROM unit_selections s JOIN villas v ON v.id = s.villa_id
          WHERE v.project_id = p.id AND s.organization_id = ${orgId} AND s.status = 'submitted') AS pending
      FROM projects p WHERE p.organization_id = ${orgId} ORDER BY p.name`),
  );
}

export async function projectInOrg(orgId: string, projectId: string): Promise<boolean> {
  const [r] = rowsOf<{ id: string }>(await db().execute(sql`SELECT id FROM projects WHERE id = ${projectId} AND organization_id = ${orgId}`));
  return !!r;
}

export async function listUnitTypes(orgId: string, projectId: string) {
  return rowsOf<{ id: string; name: string }>(
    await db().execute(sql`
      SELECT t.id, t.name FROM unit_types t JOIN projects p ON p.id = t.project_id
      WHERE t.project_id = ${projectId} AND p.organization_id = ${orgId} AND NOT t.is_archived ORDER BY t.name`),
  );
}

export async function getCatalog(orgId: string, projectId: string): Promise<CatalogCategory[]> {
  const cats = rowsOf<CatRow>(
    await db().execute(sql`
      SELECT id, project_id, name, description, deadline::text AS deadline, is_archived
      FROM selection_categories WHERE organization_id = ${orgId} AND project_id = ${projectId} AND NOT is_archived
      ORDER BY sort_order, name`),
  );
  if (cats.length === 0) return [];
  const ids = cats.map((c) => c.id);
  const opts = rowsOf<OptRow>(
    await db().execute(sql`
      SELECT id, category_id, name, description, image_url, price_delta_usd_minor::text, cost_estimate_usd_minor::text,
             lead_time_days, unit_type_ids, is_archived
      FROM selection_options
      WHERE organization_id = ${orgId} AND category_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) AND NOT is_archived
      ORDER BY sort_order, price_delta_usd_minor, name`),
  );
  return cats.map((c) => ({
    id: c.id,
    projectId: c.project_id,
    name: c.name,
    description: c.description,
    deadline: c.deadline,
    isArchived: c.is_archived,
    options: opts.filter((o) => o.category_id === c.id).map(mapOption),
  }));
}

export interface ReviewRow {
  id: string;
  villaId: string;
  unitCode: string;
  buyerName: string;
  categoryName: string;
  optionName: string;
  priceDeltaUsdMinor: bigint;
  status: SelectionStatus;
  submittedAt: string | null;
  reviewNote: string | null;
  variationId: string | null;
}

export async function listSelectionsForReview(orgId: string, projectId: string, statuses: SelectionStatus[]): Promise<ReviewRow[]> {
  const rows = rowsOf<{
    id: string; villa_id: string; unit_code: string; buyer_name: string; category_name: string; option_name: string;
    price: string; status: SelectionStatus; submitted_at: string | null; review_note: string | null; variation_id: string | null;
  }>(
    await db().execute(sql`
      SELECT s.id, s.villa_id, v.unit_code, b.display_name AS buyer_name, c.name AS category_name, o.name AS option_name,
             s.price_delta_usd_minor::text AS price, s.status, s.submitted_at::text, s.review_note, s.variation_id
      FROM unit_selections s
      JOIN villas v ON v.id = s.villa_id AND v.project_id = ${projectId}
      JOIN buyers b ON b.id = s.buyer_id AND b.organization_id = ${orgId}
      JOIN selection_categories c ON c.id = s.category_id AND c.organization_id = ${orgId}
      JOIN selection_options o ON o.id = s.option_id AND o.organization_id = ${orgId}
      WHERE s.organization_id = ${orgId} AND s.status IN (${sql.join(statuses.map((x) => sql`${x}`), sql`, `)})
      ORDER BY s.submitted_at NULLS LAST, v.unit_code, c.name`),
  );
  return rows.map((r) => ({
    id: r.id, villaId: r.villa_id, unitCode: r.unit_code, buyerName: r.buyer_name, categoryName: r.category_name,
    optionName: r.option_name, priceDeltaUsdMinor: BigInt(r.price), status: r.status, submittedAt: r.submitted_at,
    reviewNote: r.review_note, variationId: r.variation_id,
  }));
}

export interface VariationRow {
  id: string;
  villaId: string;
  unitCode: string;
  contractGroupId: string | null;
  title: string;
  priceDeltaUsdMinor: bigint;
  status: string;
  changeOrderId: string | null;
  createdAt: string;
  resolutionNote: string | null;
}

export async function listVariations(orgId: string, projectId: string): Promise<VariationRow[]> {
  const rows = rowsOf<{
    id: string; villa_id: string; unit_code: string; contract_group_id: string | null; title: string; price: string;
    status: string; change_order_id: string | null; created_at: string; resolution_note: string | null;
  }>(
    await db().execute(sql`
      SELECT cv.id, cv.villa_id, v.unit_code, cv.contract_group_id, cv.title, cv.price_delta_usd_minor::text AS price,
             cv.status, cv.change_order_id, cv.created_at::text, cv.resolution_note
      FROM contract_variations cv JOIN villas v ON v.id = cv.villa_id
      WHERE cv.organization_id = ${orgId} AND cv.project_id = ${projectId}
      ORDER BY (cv.status = 'pending_amendment') DESC, cv.created_at DESC`),
  );
  return rows.map((r) => ({
    id: r.id, villaId: r.villa_id, unitCode: r.unit_code, contractGroupId: r.contract_group_id, title: r.title,
    priceDeltaUsdMinor: BigInt(r.price), status: r.status, changeOrderId: r.change_order_id, createdAt: r.created_at,
    resolutionNote: r.resolution_note,
  }));
}

export async function listProjectUnitsWithSelections(orgId: string, projectId: string) {
  return rowsOf<{ id: string; unit_code: string; name: string | null; picks: number; approved: number }>(
    await db().execute(sql`
      SELECT v.id, v.unit_code, v.name,
        (SELECT count(*)::int FROM unit_selections s WHERE s.villa_id = v.id AND s.organization_id = ${orgId}) AS picks,
        (SELECT count(*)::int FROM unit_selections s WHERE s.villa_id = v.id AND s.organization_id = ${orgId} AND s.status = 'approved') AS approved
      FROM villas v JOIN projects p ON p.id = v.project_id
      WHERE v.project_id = ${projectId} AND p.organization_id = ${orgId}
      ORDER BY v.unit_code`),
  );
}

export interface UnitSummaryRow {
  categoryId: string;
  categoryName: string;
  deadline: string | null;
  locked: boolean;
  status: SelectionStatus | null;
  optionName: string | null;
  optionDescription: string | null;
  leadTimeDays: number | null;
  priceDeltaUsdMinor: bigint;
}
export interface UnitSummary {
  villaId: string;
  unitCode: string;
  unitName: string | null;
  projectName: string;
  buyerName: string | null;
  rows: UnitSummaryRow[];
  contractGroupId: string | null;
}

/** Site-team view of one unit (org-scoped): what to build per category, with lock state. */
export async function getUnitSummary(orgId: string, villaId: string, now: Date = new Date()): Promise<UnitSummary | null> {
  const [v] = rowsOf<{ id: string; project_id: string; unit_code: string; name: string | null; project_name: string }>(
    await db().execute(sql`
      SELECT v.id, v.project_id, v.unit_code, v.name, p.name AS project_name
      FROM villas v JOIN projects p ON p.id = v.project_id WHERE v.id = ${villaId} AND p.organization_id = ${orgId}`),
  );
  if (!v) return null;
  const cats = rowsOf<{ id: string; name: string; deadline: string | null }>(
    await db().execute(sql`
      SELECT id, name, deadline::text AS deadline FROM selection_categories
      WHERE organization_id = ${orgId} AND project_id = ${v.project_id} AND NOT is_archived ORDER BY sort_order, name`),
  );
  const sels = rowsOf<{
    category_id: string; status: SelectionStatus; option_name: string; description: string | null;
    lead_time_days: number | null; price: string; buyer_name: string;
  }>(
    await db().execute(sql`
      SELECT s.category_id, s.status, o.name AS option_name, o.description, o.lead_time_days,
             s.price_delta_usd_minor::text AS price, b.display_name AS buyer_name
      FROM unit_selections s JOIN selection_options o ON o.id = s.option_id
      JOIN buyers b ON b.id = s.buyer_id
      WHERE s.organization_id = ${orgId} AND s.villa_id = ${villaId}`),
  );
  const byCat = new Map(sels.map((s) => [s.category_id, s]));
  const [g] = rowsOf<{ id: string }>(
    await db().execute(sql`
      SELECT id FROM contract_groups WHERE organization_id = ${orgId} AND villa_id = ${villaId} AND status <> 'cancelled'
      ORDER BY created_at DESC LIMIT 1`),
  );
  return {
    villaId: v.id,
    unitCode: v.unit_code,
    unitName: v.name,
    projectName: v.project_name,
    buyerName: sels[0]?.buyer_name ?? null,
    contractGroupId: g?.id ?? null,
    rows: cats.map((c) => {
      const s = byCat.get(c.id);
      return {
        categoryId: c.id,
        categoryName: c.name,
        deadline: c.deadline,
        locked: isCategoryLocked(c.deadline, now),
        status: s?.status ?? null,
        optionName: s?.option_name ?? null,
        optionDescription: s?.description ?? null,
        leadTimeDays: s?.lead_time_days ?? null,
        priceDeltaUsdMinor: s ? BigInt(s.price) : 0n,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Buyer portal reads — ownership proven through buyer_unit_assignments.
// ---------------------------------------------------------------------------

/** The (buyer, unit) assignment row if it is portal-visible and in the buyer's org; else null. */
export async function getBuyerUnitAccess(buyerId: string, orgId: string, villaId: string) {
  const [r] = rowsOf<{ villa_id: string; project_id: string; unit_code: string; name: string | null; unit_type_id: string | null }>(
    await db().execute(sql`
      SELECT v.id AS villa_id, v.project_id, v.unit_code, v.name, m.unit_type_id
      FROM buyer_unit_assignments a
      JOIN villas v ON v.id = a.unit_id
      JOIN projects p ON p.id = v.project_id AND p.organization_id = ${orgId}
      LEFT JOIN unit_development_meta m ON m.villa_id = v.id
      WHERE a.buyer_id = ${buyerId} AND a.unit_id = ${villaId} AND a.organization_id = ${orgId}
        AND a.is_visible_in_portal AND a.status <> 'cancelled'`),
  );
  return r ?? null;
}

export async function listBuyerSelectionUnits(buyerId: string, orgId: string) {
  return rowsOf<{ villa_id: string; unit_code: string; name: string | null; project_name: string; categories: number; picks: number }>(
    await db().execute(sql`
      SELECT v.id AS villa_id, v.unit_code, v.name, p.name AS project_name,
        (SELECT count(*)::int FROM selection_categories c WHERE c.project_id = v.project_id AND c.organization_id = ${orgId} AND NOT c.is_archived) AS categories,
        (SELECT count(*)::int FROM unit_selections s WHERE s.villa_id = v.id AND s.buyer_id = ${buyerId} AND s.organization_id = ${orgId}) AS picks
      FROM buyer_unit_assignments a
      JOIN villas v ON v.id = a.unit_id
      JOIN projects p ON p.id = v.project_id AND p.organization_id = ${orgId}
      WHERE a.buyer_id = ${buyerId} AND a.organization_id = ${orgId} AND a.is_visible_in_portal AND a.status <> 'cancelled'
      ORDER BY v.unit_code`),
  );
}

export interface BuyerCategoryView {
  id: string;
  name: string;
  description: string | null;
  deadline: string | null;
  locked: boolean;
  selection: { optionId: string; status: SelectionStatus; priceDeltaUsdMinor: bigint; reviewNote: string | null } | null;
  options: CatalogOption[];
}
export interface BuyerUnitSelections {
  villaId: string;
  unitCode: string;
  unitName: string | null;
  categories: BuyerCategoryView[];
}

/** One unit's catalog (options filtered to its unit type) + this buyer's picks. Null if not the buyer's unit. */
export async function getBuyerUnitSelections(buyerId: string, orgId: string, villaId: string, now: Date = new Date()): Promise<BuyerUnitSelections | null> {
  const access = await getBuyerUnitAccess(buyerId, orgId, villaId);
  if (!access) return null;
  const catalog = await getCatalog(orgId, access.project_id);
  const sels = rowsOf<{ category_id: string; option_id: string; status: SelectionStatus; price: string; review_note: string | null }>(
    await db().execute(sql`
      SELECT category_id, option_id, status, price_delta_usd_minor::text AS price, review_note
      FROM unit_selections WHERE organization_id = ${orgId} AND villa_id = ${villaId} AND buyer_id = ${buyerId}`),
  );
  const byCat = new Map(sels.map((s) => [s.category_id, s]));
  return {
    villaId: access.villa_id,
    unitCode: access.unit_code,
    unitName: access.name,
    categories: catalog
      .map((c) => {
        const s = byCat.get(c.id);
        return {
          id: c.id,
          name: c.name,
          description: c.description,
          deadline: c.deadline,
          locked: isCategoryLocked(c.deadline, now),
          selection: s ? { optionId: s.option_id, status: s.status, priceDeltaUsdMinor: BigInt(s.price), reviewNote: s.review_note } : null,
          options: c.options.filter((o) => optionAppliesToUnitType(o.unitTypeIds, access.unit_type_id) || o.id === s?.option_id),
        };
      })
      .filter((c) => c.options.length > 0 || c.selection),
  };
}

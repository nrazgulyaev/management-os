import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import {
  baliToday,
  buildDealRoom,
  type DealFacts,
  type DealRoom,
} from "@/lib/development/sales/deal-room-pure";

/**
 * Deal Room reads. Every query is filtered by the caller's org (passed in by
 * the page from requireOrgId()); contract groups carry a NOT NULL
 * organization_id (0163), so child rows are reached only through an
 * org-checked group id.
 */

type Db = NonNullable<ReturnType<typeof getDb>>;

const inList = (ids: string[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);
const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);

export interface ClosedDay {
  date: string;
  name: string;
}

export async function listClosedDays(organizationId: string): Promise<ClosedDay[]> {
  const db = getDb();
  if (!db) return [];
  return rowsOf<{ date: string; name: string }>(
    await db.execute(sql`
      SELECT to_char(closed_date, 'YYYY-MM-DD') AS date, name
        FROM org_closed_days WHERE organization_id = ${organizationId}
       ORDER BY closed_date`),
  );
}

interface GroupHead {
  id: string;
  status: string;
  completed_at: string | null;
  reservation_id: string | null;
  villa_id: string;
  buyer: string;
  unit_code: string | null;
  villa_name: string | null;
  project_name: string;
  project_id: string;
  contract_date: string;
  total_usd_minor: string;
}

async function loadFacts(db: Db, organizationId: string, heads: GroupHead[]): Promise<Map<string, DealFacts>> {
  const out = new Map<string, DealFacts>();
  if (heads.length === 0) return out;
  const groupIds = heads.map((h) => h.id);
  const resIds = heads.map((h) => h.reservation_id).filter((x): x is string => !!x);
  const villaIds = [...new Set(heads.map((h) => h.villa_id))];

  const [parts, milestones, manual, reservations, handovers] = await Promise.all([
    db.execute(sql`
      SELECT contract_group_id AS gid, status FROM contracts
       WHERE contract_group_id IN (${inList(groupIds)}) AND status <> 'cancelled'`),
    db.execute(sql`
      SELECT id, contract_group_id AS gid, sequence, name, expected_amount_usd_minor::text AS amount,
             to_char(expected_due_date, 'YYYY-MM-DD') AS due, status, paid_at
        FROM contract_milestones
       WHERE contract_group_id IN (${inList(groupIds)})`),
    db.execute(sql`
      SELECT contract_group_id AS gid, item_key, stage, label,
             to_char(due_date, 'YYYY-MM-DD') AS due, note, done_at, removed_at
        FROM deal_checklist_items
       WHERE organization_id = ${organizationId} AND contract_group_id IN (${inList(groupIds)})`),
    resIds.length
      ? db.execute(sql`SELECT id, status, paid_at, expires_at FROM reservations WHERE id IN (${inList(resIds)})`)
      : Promise.resolve([]),
    db.execute(sql`
      SELECT DISTINCT ON (source_villa_id) source_villa_id AS villa_id, status
        FROM villa_handovers
       WHERE source_organization_id = ${organizationId} AND source_villa_id IN (${inList(villaIds)})
       ORDER BY source_villa_id, created_at DESC`),
  ]);

  const resById = new Map(
    rowsOf<{ id: string; status: string; paid_at: unknown; expires_at: unknown }>(reservations).map((r) => [r.id, r]),
  );
  const hoByVilla = new Map(rowsOf<{ villa_id: string; status: string }>(handovers).map((h) => [h.villa_id, h.status]));
  for (const h of heads) {
    const r = h.reservation_id ? resById.get(h.reservation_id) : undefined;
    out.set(h.id, {
      groupStatus: h.status,
      completedAt: iso(h.completed_at),
      reservation: r ? { status: r.status, paidAt: iso(r.paid_at), expiresAt: iso(r.expires_at) } : null,
      parts: [],
      milestones: [],
      handoverStatus: hoByVilla.get(h.villa_id) ?? null,
      manual: [],
    });
  }
  for (const p of rowsOf<{ gid: string; status: string }>(parts)) out.get(p.gid)?.parts.push({ status: p.status });
  for (const m of rowsOf<{ id: string; gid: string; sequence: number; name: string; amount: string; due: string | null; status: string; paid_at: unknown }>(milestones)) {
    out.get(m.gid)?.milestones.push({
      id: m.id, sequence: Number(m.sequence), name: m.name, amountUsdMinor: Number(m.amount),
      dueDate: m.due, status: m.status, paidAt: iso(m.paid_at),
    });
  }
  for (const m of rowsOf<{ gid: string; item_key: string; stage: string; label: string | null; due: string | null; note: string | null; done_at: unknown; removed_at: unknown }>(manual)) {
    out.get(m.gid)?.manual.push({
      itemKey: m.item_key, stage: m.stage, label: m.label, dueDate: m.due, note: m.note,
      doneAt: iso(m.done_at), removedAt: iso(m.removed_at),
    });
  }
  return out;
}

const HEAD_SQL = sql`
  SELECT cg.id, cg.status, cg.completed_at, cg.reservation_id, cg.villa_id,
         c.full_name AS buyer, v.unit_code, v.name AS villa_name,
         p.name AS project_name, p.id AS project_id,
         to_char(cg.contract_date, 'YYYY-MM-DD') AS contract_date,
         cg.total_contract_value_usd_minor::text AS total_usd_minor
    FROM contract_groups cg
    JOIN contacts c ON c.id = cg.contact_id
    JOIN villas v ON v.id = cg.villa_id
    JOIN projects p ON p.id = cg.project_id`;

export interface DealRoomData {
  room: DealRoom;
  today: string;
  closedDays: ClosedDay[];
}

export async function getDealRoom(organizationId: string, contractGroupId: string): Promise<DealRoomData | null> {
  const db = getDb();
  if (!db) return null;
  const heads = rowsOf<GroupHead>(
    await db.execute(sql`${HEAD_SQL} WHERE cg.id = ${contractGroupId} AND cg.organization_id = ${organizationId}`),
  );
  if (heads.length === 0) return null;
  const [facts, closedDays] = await Promise.all([loadFacts(db, organizationId, heads), listClosedDays(organizationId)]);
  const today = baliToday();
  const closed = new Set(closedDays.map((d) => d.date));
  return { room: buildDealRoom(facts.get(contractGroupId)!, today, closed), today, closedDays };
}

export interface DealRow {
  id: string;
  buyer: string;
  unit: string;
  projectName: string;
  contractDate: string;
  totalUsdMinor: number;
  status: string;
  room: DealRoom;
}

export async function listDeals(
  organizationId: string,
  opts: { includeClosed?: boolean; projectId?: string | null } = {},
): Promise<{ deals: DealRow[]; today: string; closedDays: ClosedDay[] }> {
  const db = getDb();
  const today = baliToday();
  if (!db) return { deals: [], today, closedDays: [] };
  const heads = rowsOf<GroupHead>(
    await db.execute(sql`${HEAD_SQL}
      WHERE cg.organization_id = ${organizationId}
        AND cg.status NOT IN ('cancelled', 'draft')
        ${opts.includeClosed ? sql`` : sql`AND cg.status <> 'completed'`}
        ${opts.projectId ? sql`AND cg.project_id = ${opts.projectId}` : sql``}
      ORDER BY cg.contract_date DESC
      LIMIT 500`),
  );
  const [facts, closedDays] = await Promise.all([loadFacts(db, organizationId, heads), listClosedDays(organizationId)]);
  const closed = new Set(closedDays.map((d) => d.date));
  const deals = heads.map((h) => ({
    id: h.id,
    buyer: h.buyer,
    unit: h.unit_code || h.villa_name || "Unit",
    projectName: h.project_name,
    contractDate: h.contract_date,
    totalUsdMinor: Number(h.total_usd_minor),
    status: h.status,
    room: buildDealRoom(facts.get(h.id)!, today, closed),
  }));
  // Overdue first, then soonest key date.
  deals.sort((a, b) => {
    if ((b.room.overdueCount > 0 ? 1 : 0) !== (a.room.overdueCount > 0 ? 1 : 0)) return b.room.overdueCount - a.room.overdueCount;
    const ad = a.room.keyDates[0]?.date ?? "9999";
    const bd = b.room.keyDates[0]?.date ?? "9999";
    return ad.localeCompare(bd);
  });
  return { deals, today, closedDays };
}

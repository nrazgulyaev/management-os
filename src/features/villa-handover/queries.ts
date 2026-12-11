import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { villaHandovers } from "@/lib/db/schema/villa-handovers";
import { organizations } from "@/lib/db/schema/saas";
import { projects } from "@/lib/db/schema/projects";
import type { HandoverPayload } from "./handover-pure";

/**
 * Stage 4 — read side of the Development → Management villa handover.
 * Every reader takes the CALLER's organisation id (from requireOrgId) and
 * filters on it: the developer sees its outgoing handovers, the management
 * company its incoming ones.
 */

export interface HandoverListRow {
  id: string;
  status: string;
  payload: HandoverPayload;
  note: string | null;
  decisionNote: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  counterpartyName: string;
  targetVillaId: string | null;
}

export async function listOutgoingHandovers(organizationId: string): Promise<HandoverListRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select({
      id: villaHandovers.id,
      status: villaHandovers.status,
      payload: villaHandovers.payload,
      note: villaHandovers.note,
      decisionNote: villaHandovers.decisionNote,
      createdAt: villaHandovers.createdAt,
      decidedAt: villaHandovers.decidedAt,
      counterpartyName: organizations.name,
      targetVillaId: villaHandovers.targetVillaId,
    })
    .from(villaHandovers)
    .innerJoin(organizations, eq(organizations.id, villaHandovers.targetOrganizationId))
    .where(eq(villaHandovers.sourceOrganizationId, organizationId))
    .orderBy(desc(villaHandovers.createdAt))
    .limit(200);
  return rows.map((r) => ({ ...r, payload: r.payload as HandoverPayload }));
}

export async function listIncomingHandovers(organizationId: string): Promise<HandoverListRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select({
      id: villaHandovers.id,
      status: villaHandovers.status,
      payload: villaHandovers.payload,
      note: villaHandovers.note,
      decisionNote: villaHandovers.decisionNote,
      createdAt: villaHandovers.createdAt,
      decidedAt: villaHandovers.decidedAt,
      counterpartyName: organizations.name,
      targetVillaId: villaHandovers.targetVillaId,
    })
    .from(villaHandovers)
    .innerJoin(organizations, eq(organizations.id, villaHandovers.sourceOrganizationId))
    .where(eq(villaHandovers.targetOrganizationId, organizationId))
    .orderBy(desc(villaHandovers.createdAt))
    .limit(200);
  return rows.map((r) => ({ ...r, payload: r.payload as HandoverPayload }));
}

/** The developer's villas that have no open handover yet. */
export async function listHandoverableVillas(
  organizationId: string,
): Promise<Array<{ id: string; label: string }>> {
  const db = getDb();
  if (!db) return [];
  const res = await db.execute(sql`
    SELECT v.id::text AS id,
           p.name || ' · ' || v.unit_code || COALESCE(' — ' || v.name, '') AS label
      FROM villas v
      JOIN projects p ON p.id = v.project_id
     WHERE p.organization_id = ${organizationId}
       AND v.status <> 'archived'
       AND NOT EXISTS (
         SELECT 1 FROM villa_handovers h
          WHERE h.source_villa_id = v.id AND h.status IN ('pending', 'accepted')
       )
     ORDER BY p.name, v.unit_code
     LIMIT 500
  `);
  return rowsOf<{ id: string; label: string }>(res);
}

/** The receiving company's projects (to place the villa in). */
export async function listOrgProjects(
  organizationId: string,
): Promise<Array<{ id: string; name: string }>> {
  const db = getDb();
  if (!db) return [];
  return db
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), sql`${projects.status} <> 'archived'`))
    .orderBy(projects.name)
    .limit(500);
}

export async function getOrgCode(organizationId: string): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const [o] = await db
    .select({ code: organizations.organizationCode })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return o?.code ?? null;
}

import "server-only";

import { sql } from "drizzle-orm";
import { rowsOf, type getDb } from "@/lib/db/client";
import { genPunchCode } from "@/lib/development/punch-list/punch-pure";

/** Punch-list shared reads/writes (org-scoped). Used by the online actions and the offline sync actions. */
export interface PunchCtx {
  db: NonNullable<ReturnType<typeof getDb>>;
  organizationId: string;
  userId: string | null;
}

export interface Refs {
  projectId: string;
  villaId?: string | null;
  vendorId?: string | null;
  assigneeUserId?: string | null;
  drawingId?: string | null;
}

/** Returns an error string when any reference is outside the org / project. */
export async function checkRefs(c: PunchCtx, r: Refs): Promise<string | null> {
  const [p] = rowsOf<{ id: string }>(
    await c.db.execute(sql`SELECT id FROM projects WHERE id = ${r.projectId} AND organization_id = ${c.organizationId}`),
  );
  if (!p) return "Project not found.";
  if (r.villaId) {
    const [v] = rowsOf<{ id: string }>(
      await c.db.execute(sql`SELECT id FROM villas WHERE id = ${r.villaId} AND project_id = ${r.projectId}`),
    );
    if (!v) return "Unit not found in this project.";
  }
  if (r.vendorId) {
    const [v] = rowsOf<{ id: string }>(
      await c.db.execute(sql`SELECT id FROM vendors WHERE id = ${r.vendorId} AND organization_id = ${c.organizationId}`),
    );
    if (!v) return "Contractor not found.";
  }
  if (r.assigneeUserId) {
    const [u] = rowsOf<{ id: string }>(
      await c.db.execute(sql`SELECT id FROM app_users WHERE id = ${r.assigneeUserId} AND organization_id = ${c.organizationId}`),
    );
    if (!u) return "Assignee not found.";
  }
  if (r.drawingId) {
    const [d] = rowsOf<{ id: string }>(
      await c.db.execute(
        sql`SELECT id FROM drawings WHERE id = ${r.drawingId} AND organization_id = ${c.organizationId} AND project_id = ${r.projectId}`,
      ),
    );
    if (!d) return "Drawing not found in this project.";
  }
  return null;
}

export async function ownItem(c: PunchCtx, id: string) {
  const [r] = rowsOf<{ id: string; project_id: string; status: string; code: string }>(
    await c.db.execute(
      sql`SELECT pi.id, pi.project_id, pi.status, pi.code FROM punch_items pi
            JOIN projects p ON p.id = pi.project_id AND p.organization_id = ${c.organizationId}
           WHERE pi.id = ${id} AND pi.organization_id = ${c.organizationId}`,
    ),
  );
  return r ?? null;
}

export async function insertItem(
  c: PunchCtx,
  d: {
    projectId: string; villaId: string | null; location: string | null; trade: string; description: string; priority: string;
    vendorId: string | null; assigneeUserId: string | null; dueDate: string | null; drawingId: string | null; sheetRef: string | null;
    /** Offline create key: unique per org, lets later ops address the snag before it has a known id. */
    clientOpId?: string | null;
  },
): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = genPunchCode();
    const rows = rowsOf<{ id: string }>(
      await c.db.execute(sql`
        INSERT INTO punch_items (organization_id, project_id, villa_id, code, location, trade, description, priority,
                                 vendor_id, assignee_user_id, due_date, drawing_id, sheet_ref, created_by, client_op_id)
        VALUES (${c.organizationId}, ${d.projectId}, ${d.villaId}, ${code}, ${d.location}, ${d.trade}, ${d.description}, ${d.priority},
                ${d.vendorId}, ${d.assigneeUserId}, ${d.dueDate}, ${d.drawingId}, ${d.sheetRef}, ${c.userId}, ${d.clientOpId ?? null})
        ON CONFLICT (organization_id, code) DO NOTHING
        RETURNING id`),
    );
    if (rows[0]) return rows[0].id;
  }
  throw new Error("Could not allocate a snag code.");
}


/** Resolve a snag by server id OR by the client op id it was created with offline. Org-scoped. */
export async function resolveItemRef(
  c: PunchCtx,
  ref: { id?: string | null; clientId?: string | null },
): Promise<{ id: string; project_id: string; status: string; code: string } | null> {
  if (ref.id) return ownItem(c, ref.id);
  if (!ref.clientId) return null;
  const [r] = rowsOf<{ id: string; project_id: string; status: string; code: string }>(
    await c.db.execute(
      sql`SELECT pi.id, pi.project_id, pi.status, pi.code FROM punch_items pi
            JOIN projects p ON p.id = pi.project_id AND p.organization_id = ${c.organizationId}
           WHERE pi.client_op_id = ${ref.clientId} AND pi.organization_id = ${c.organizationId}`,
    ),
  );
  return r ?? null;
}

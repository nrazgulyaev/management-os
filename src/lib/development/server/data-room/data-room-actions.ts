"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { uploadDocument } from "@/features/storage/storage-service";
import { DEFAULT_NDA_TEXT, generateToken, hashToken } from "@/lib/development/data-room/data-room-pure";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Data room management (GP side). Org + actor come from the session; every
 * room / folder / document / investor / prospect id is re-checked against the
 * org before use. Prospect link tokens are returned ONCE to the caller and
 * stored only as a hash — never written to audit metadata or logs.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const uuid = z.string().uuid();
const BASE = "/development-os/data-rooms";
const MAX_UPLOAD = 25 * 1024 * 1024;

async function ctx() {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return { db, organizationId, userId: user.appUser?.id ?? null };
}
type Ctx = Awaited<ReturnType<typeof ctx>>;

async function audit(c: Ctx, action: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await recordAuditEvent({ organizationId: c.organizationId, actorUserId: c.userId, action, entityType: "data_room", entityId, metadata });
}

async function ownRoom(c: Ctx, roomId: string) {
  if (!uuid.safeParse(roomId).success) return null;
  const [r] = rowsOf<{ id: string; project_id: string; status: string }>(await c.db.execute(sql`
    SELECT id, project_id, status FROM data_rooms WHERE id = ${roomId} AND organization_id = ${c.organizationId}`));
  return r ?? null;
}

function parseExpiry(raw: string | null | undefined): { ok: true; at: Date | null } | { ok: false; error: string } {
  if (!raw) return { ok: true, at: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { ok: false, error: "Invalid expiry date." };
  const at = new Date(`${raw}T23:59:59Z`);
  if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) return { ok: false, error: "Expiry must be in the future." };
  return { ok: true, at };
}

const createSchema = z.object({
  projectId: uuid,
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional(),
  ndaRequired: z.boolean().default(true),
  ndaText: z.string().trim().min(10).max(4000).optional(),
  watermark: z.boolean().default(true),
});

export async function createRoomAction(input: z.input<typeof createSchema>): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  const c = await ctx();
  const p = createSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input" };
  const [proj] = rowsOf<{ id: string }>(await c.db.execute(sql`SELECT id FROM projects WHERE id = ${p.data.projectId} AND organization_id = ${c.organizationId}`));
  if (!proj) return { ok: false, error: "Project not found." };
  const [row] = rowsOf<{ id: string }>(await c.db.execute(sql`
    INSERT INTO data_rooms (organization_id, project_id, name, description, nda_required, nda_text, watermark, created_by)
    VALUES (${c.organizationId}, ${p.data.projectId}, ${p.data.name}, ${p.data.description ?? null}, ${p.data.ndaRequired}, ${p.data.ndaText ?? DEFAULT_NDA_TEXT}, ${p.data.watermark}, ${c.userId})
    RETURNING id`));
  await audit(c, "data_room.created", row.id, { projectId: p.data.projectId });
  revalidatePath(BASE);
  return { ok: true, id: row.id };
});
}

export async function setRoomStatusAction(roomId: string, status: "active" | "archived"): Promise<Result> {
  return userFacing(async () => {
  const c = await ctx();
  if (status !== "active" && status !== "archived") return { ok: false, error: "Invalid status." };
  const room = await ownRoom(c, roomId);
  if (!room) return { ok: false, error: "Room not found." };
  await c.db.execute(sql`UPDATE data_rooms SET status = ${status}, updated_at = now() WHERE id = ${roomId} AND organization_id = ${c.organizationId}`);
  await audit(c, status === "archived" ? "data_room.archived" : "data_room.reopened", roomId);
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true };
});
}

export async function addFolderAction(roomId: string, name: string): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room) return { ok: false, error: "Room not found." };
  const n = name.trim();
  if (n.length < 1 || n.length > 80) return { ok: false, error: "Folder name must be 1-80 characters." };
  const [row] = rowsOf<{ id: string }>(await c.db.execute(sql`
    INSERT INTO data_room_folders (organization_id, room_id, name, sort_order)
    VALUES (${c.organizationId}, ${roomId}, ${n}, (SELECT coalesce(max(sort_order), 0) + 1 FROM data_room_folders WHERE room_id = ${roomId} AND organization_id = ${c.organizationId}))
    RETURNING id`));
  await audit(c, "data_room.folder_added", roomId, { folderId: row.id });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true, id: row.id };
});
}

export async function deleteFolderAction(roomId: string, folderId: string): Promise<Result> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room || !uuid.safeParse(folderId).success) return { ok: false, error: "Not found." };
  // Documents stay in the room (moved to "no folder").
  await c.db.execute(sql`UPDATE data_room_documents SET folder_id = NULL WHERE room_id = ${roomId} AND organization_id = ${c.organizationId} AND folder_id = ${folderId}`);
  await c.db.execute(sql`DELETE FROM data_room_folders WHERE id = ${folderId} AND room_id = ${roomId} AND organization_id = ${c.organizationId}`);
  await audit(c, "data_room.folder_deleted", roomId, { folderId });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true };
});
}

async function ownFolder(c: Ctx, roomId: string, folderId: string | null | undefined): Promise<string | null | "bad"> {
  if (!folderId) return null;
  if (!uuid.safeParse(folderId).success) return "bad";
  const [f] = rowsOf<{ id: string }>(await c.db.execute(sql`SELECT id FROM data_room_folders WHERE id = ${folderId} AND room_id = ${roomId} AND organization_id = ${c.organizationId}`));
  return f ? f.id : "bad";
}

export async function linkDocumentAction(roomId: string, documentId: string, folderId?: string | null): Promise<Result> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room) return { ok: false, error: "Room not found." };
  if (!uuid.safeParse(documentId).success) return { ok: false, error: "Document not found." };
  const [doc] = rowsOf<{ id: string }>(await c.db.execute(sql`
    SELECT id FROM documents WHERE id = ${documentId} AND organization_id = ${c.organizationId} AND status = 'active' AND storage_path IS NOT NULL AND storage_path <> ''`));
  if (!doc) return { ok: false, error: "Document not found or has no file." };
  const folder = await ownFolder(c, roomId, folderId);
  if (folder === "bad") return { ok: false, error: "Folder not found." };
  await c.db.execute(sql`
    INSERT INTO data_room_documents (organization_id, room_id, folder_id, document_id, added_by)
    VALUES (${c.organizationId}, ${roomId}, ${folder}, ${documentId}, ${c.userId})
    ON CONFLICT (room_id, document_id) DO UPDATE SET folder_id = EXCLUDED.folder_id`);
  await audit(c, "data_room.document_linked", roomId, { documentId });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true };
});
}

export async function uploadRoomDocumentAction(formData: FormData): Promise<Result> {
  return userFacing(async () => {
  const c = await ctx();
  const roomId = String(formData.get("roomId") ?? "");
  const room = await ownRoom(c, roomId);
  if (!room) return { ok: false, error: "Room not found." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a file." };
  if (file.size > MAX_UPLOAD) return { ok: false, error: "File is larger than 25 MB." };
  const folder = await ownFolder(c, roomId, (formData.get("folderId") as string) || null);
  if (folder === "bad") return { ok: false, error: "Folder not found." };
  const title = String(formData.get("title") ?? "").trim() || file.name;
  const up = await uploadDocument({
    organizationId: c.organizationId, entityType: "project", entityId: room.project_id, documentType: "data_room",
    title: title.slice(0, 200), fileName: file.name, mimeType: file.type || "application/octet-stream",
    bytes: new Uint8Array(await file.arrayBuffer()), visibility: "operator_only", uploadedBy: c.userId,
  });
  if (!up.ok || !up.documentId) return { ok: false, error: up.error ?? "Upload failed." };
  return linkDocumentAction(roomId, up.documentId, folder);
});
}

export async function removeDocumentAction(roomId: string, linkId: string): Promise<Result> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room || !uuid.safeParse(linkId).success) return { ok: false, error: "Not found." };
  await c.db.execute(sql`DELETE FROM data_room_documents WHERE id = ${linkId} AND room_id = ${roomId} AND organization_id = ${c.organizationId}`);
  await audit(c, "data_room.document_removed", roomId, { linkId });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true };
});
}

export async function grantInvestorAction(roomId: string, investorId: string, expiresOn?: string | null): Promise<Result<{ id: string }>> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room) return { ok: false, error: "Room not found." };
  if (!uuid.safeParse(investorId).success) return { ok: false, error: "Investor not found." };
  const exp = parseExpiry(expiresOn);
  if (!exp.ok) return exp;
  const [inv] = rowsOf<{ legal_name: string }>(await c.db.execute(sql`SELECT legal_name FROM investors WHERE id = ${investorId} AND organization_id = ${c.organizationId}`));
  if (!inv) return { ok: false, error: "Investor not found." };
  const [live] = rowsOf<{ id: string }>(await c.db.execute(sql`SELECT id FROM data_room_grants WHERE room_id = ${roomId} AND organization_id = ${c.organizationId} AND investor_id = ${investorId} AND revoked_at IS NULL`));
  if (live) return { ok: false, error: "This investor already has access." };
  const [row] = rowsOf<{ id: string }>(await c.db.execute(sql`
    INSERT INTO data_room_grants (organization_id, room_id, investor_id, label, expires_at, created_by)
    VALUES (${c.organizationId}, ${roomId}, ${investorId}, ${inv.legal_name}, ${exp.at}, ${c.userId}) RETURNING id`));
  await audit(c, "data_room.investor_granted", roomId, { grantId: row.id, investorId });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true, id: row.id };
});
}

/** Returns the secret link token ONCE; only its hash is stored. */
export async function grantProspectAction(roomId: string, prospectId: string, expiresOn?: string | null): Promise<Result<{ id: string; token: string }>> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room) return { ok: false, error: "Room not found." };
  if (!uuid.safeParse(prospectId).success) return { ok: false, error: "Prospect not found." };
  const exp = parseExpiry(expiresOn);
  if (!exp.ok) return exp;
  const [pr] = rowsOf<{ prospect_name: string }>(await c.db.execute(sql`SELECT prospect_name FROM capital_raise_prospects WHERE id = ${prospectId} AND organization_id = ${c.organizationId}`));
  if (!pr) return { ok: false, error: "Prospect not found." };
  const token = generateToken();
  const [row] = rowsOf<{ id: string }>(await c.db.execute(sql`
    INSERT INTO data_room_grants (organization_id, room_id, prospect_id, label, token_hash, expires_at, created_by)
    VALUES (${c.organizationId}, ${roomId}, ${prospectId}, ${pr.prospect_name}, ${hashToken(token)}, ${exp.at}, ${c.userId}) RETURNING id`));
  await audit(c, "data_room.prospect_granted", roomId, { grantId: row.id, prospectId });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true, id: row.id, token };
});
}

/** New secret link for a live prospect grant; the old link stops working immediately. */
export async function rotateProspectLinkAction(roomId: string, grantId: string): Promise<Result<{ token: string }>> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room || !uuid.safeParse(grantId).success) return { ok: false, error: "Not found." };
  const token = generateToken();
  const res = rowsOf<{ id: string }>(await c.db.execute(sql`
    UPDATE data_room_grants SET token_hash = ${hashToken(token)}
     WHERE id = ${grantId} AND room_id = ${roomId} AND organization_id = ${c.organizationId} AND prospect_id IS NOT NULL AND revoked_at IS NULL
     RETURNING id`));
  if (!res[0]) return { ok: false, error: "Grant not found or already revoked." };
  await audit(c, "data_room.link_rotated", roomId, { grantId });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true, token };
});
}

export async function setGrantExpiryAction(roomId: string, grantId: string, expiresOn: string | null): Promise<Result> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room || !uuid.safeParse(grantId).success) return { ok: false, error: "Not found." };
  const exp = parseExpiry(expiresOn);
  if (!exp.ok) return exp;
  const res = rowsOf<{ id: string }>(await c.db.execute(sql`
    UPDATE data_room_grants SET expires_at = ${exp.at}
     WHERE id = ${grantId} AND room_id = ${roomId} AND organization_id = ${c.organizationId} AND revoked_at IS NULL RETURNING id`));
  if (!res[0]) return { ok: false, error: "Grant not found or already revoked." };
  await audit(c, "data_room.expiry_changed", roomId, { grantId, expiresOn });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true };
});
}

export async function revokeGrantAction(roomId: string, grantId: string): Promise<Result> {
  return userFacing(async () => {
  const c = await ctx();
  const room = await ownRoom(c, roomId);
  if (!room || !uuid.safeParse(grantId).success) return { ok: false, error: "Not found." };
  const res = rowsOf<{ id: string }>(await c.db.execute(sql`
    UPDATE data_room_grants SET revoked_at = now(), revoked_by = ${c.userId}
     WHERE id = ${grantId} AND room_id = ${roomId} AND organization_id = ${c.organizationId} AND revoked_at IS NULL RETURNING id`));
  if (!res[0]) return { ok: false, error: "Grant not found or already revoked." };
  await audit(c, "data_room.grant_revoked", roomId, { grantId });
  revalidatePath(`${BASE}/${roomId}`);
  return { ok: true };
});
}

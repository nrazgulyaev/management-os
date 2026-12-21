import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import {
  grantStatus,
  hashNdaText,
  hashToken,
  isWellFormedToken,
  needsNda,
  SIGNED_URL_TTL_SECONDS,
  validateNdaAck,
  watermarkedFileName,
  type GrantStatus,
} from "@/lib/development/data-room/data-room-pure";

/**
 * Data room — the ONLY path by which a viewer (portal investor or token-link
 * prospect) reaches a room or a file. Every call re-resolves the grant from the
 * DB (so revoke / expiry / archive take effect instantly), checks the NDA gate,
 * confirms the document is in THAT room and in the room's org, writes the view
 * log row, and only then asks the signer for a ~60 s signed URL. Tokens are
 * hashed before they touch SQL and never logged.
 */

export type GrantRef =
  | { kind: "investor"; investorId: string; roomId: string }
  | { kind: "token"; token: string };

export interface RequestCtx { ip: string | null; userAgent: string | null }

export interface ResolvedGrant {
  grantId: string;
  organizationId: string;
  roomId: string;
  viewerLabel: string;
  kind: "investor" | "prospect";
  ndaAcceptedAt: Date | null;
  ndaSignedName: string | null;
  expiresAt: Date | null;
  room: { name: string; description: string | null; ndaRequired: boolean; ndaText: string; watermark: boolean; projectName: string | null };
}
export type ResolveFail = { ok: false; reason: "not_found" | "revoked" | "expired" | "archived" };
export type Resolved = { ok: true; grant: ResolvedGrant } | ResolveFail;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface GrantSqlRow {
  grant_id: string; organization_id: string; room_id: string; label: string;
  investor_id: string | null; revoked_at: string | Date | null; expires_at: string | Date | null;
  nda_accepted_at: string | Date | null; nda_signed_name: string | null;
  room_name: string; room_description: string | null; room_status: string;
  nda_required: boolean; nda_text: string; watermark: boolean; project_name: string | null;
}
const d = (x: string | Date | null): Date | null => (x ? new Date(x) : null);

export async function resolveGrant(ref: GrantRef, now = new Date()): Promise<Resolved> {
  const db = getDb();
  if (!db) return { ok: false, reason: "not_found" };
  let rows: GrantSqlRow[];
  if (ref.kind === "investor") {
    if (!UUID.test(ref.investorId) || !UUID.test(ref.roomId)) return { ok: false, reason: "not_found" };
    rows = rowsOf<GrantSqlRow>(await db.execute(sql`
      SELECT g.id AS grant_id, g.organization_id, g.room_id, g.label, g.investor_id, g.revoked_at, g.expires_at,
             g.nda_accepted_at, g.nda_signed_name,
             r.name AS room_name, r.description AS room_description, r.status AS room_status,
             r.nda_required, r.nda_text, r.watermark, p.name AS project_name
        FROM data_room_grants g
        JOIN data_rooms r ON r.id = g.room_id AND r.organization_id = g.organization_id
        JOIN investors i ON i.id = g.investor_id AND i.organization_id = r.organization_id
        LEFT JOIN projects p ON p.id = r.project_id AND p.organization_id = r.organization_id
       WHERE g.investor_id = ${ref.investorId} AND g.room_id = ${ref.roomId}
       ORDER BY g.revoked_at IS NULL DESC, g.created_at DESC
       LIMIT 1`));
  } else {
    if (!isWellFormedToken(ref.token)) return { ok: false, reason: "not_found" };
    rows = rowsOf<GrantSqlRow>(await db.execute(sql`
      SELECT g.id AS grant_id, g.organization_id, g.room_id, g.label, g.investor_id, g.revoked_at, g.expires_at,
             g.nda_accepted_at, g.nda_signed_name,
             r.name AS room_name, r.description AS room_description, r.status AS room_status,
             r.nda_required, r.nda_text, r.watermark, p.name AS project_name
        FROM data_room_grants g
        JOIN data_rooms r ON r.id = g.room_id AND r.organization_id = g.organization_id
        LEFT JOIN projects p ON p.id = r.project_id AND p.organization_id = r.organization_id
       WHERE g.token_hash = ${hashToken(ref.token)}
       LIMIT 1`));
  }
  const r = rows[0];
  if (!r) return { ok: false, reason: "not_found" };
  const st: GrantStatus = grantStatus({ revokedAt: d(r.revoked_at), expiresAt: d(r.expires_at), roomStatus: r.room_status }, now);
  if (st === "revoked") return { ok: false, reason: "revoked" };
  if (st === "room_archived") return { ok: false, reason: "archived" };
  if (st === "expired") return { ok: false, reason: "expired" };
  return {
    ok: true,
    grant: {
      grantId: r.grant_id, organizationId: r.organization_id, roomId: r.room_id, viewerLabel: r.label,
      kind: r.investor_id ? "investor" : "prospect",
      ndaAcceptedAt: d(r.nda_accepted_at), ndaSignedName: r.nda_signed_name, expiresAt: d(r.expires_at),
      room: { name: r.room_name, description: r.room_description, ndaRequired: r.nda_required, ndaText: r.nda_text, watermark: r.watermark, projectName: r.project_name },
    },
  };
}

// ---- signed URLs (stubbable) ---------------------------------------------------------

export interface SignInput { bucket: string; path: string; ttlSeconds: number; downloadName?: string }
export type SignResult = { ok: true; url: string } | { ok: false; error: string };
export type Signer = (i: SignInput) => Promise<SignResult>;

const supabaseSigner: Signer = async ({ bucket, path, ttlSeconds, downloadName }) => {
  const admin = getSupabaseAdmin();
  if (!admin) return { ok: false, error: "File storage is not configured." };
  const { data, error } = await admin.storage
    .from(bucket)
    .createSignedUrl(path, ttlSeconds, downloadName ? { download: downloadName } : undefined);
  if (error || !data) return { ok: false, error: "Could not prepare the file." };
  return { ok: true, url: data.signedUrl };
};
let signer: Signer = supabaseSigner;
/** Test seam only. */
export function _setSignerForTest(s: Signer | null): void {
  signer = s ?? supabaseSigner;
}

// ---- viewer operations ---------------------------------------------------------------

export interface RoomDocView {
  linkId: string; documentId: string; title: string; fileName: string | null; mimeType: string | null;
  sizeBytes: number | null; folderId: string | null; folderName: string | null; addedAt: Date;
}

export async function listRoomDocuments(g: ResolvedGrant): Promise<RoomDocView[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{ link_id: string; document_id: string; title: string; file_name: string | null; mime_type: string | null; size_bytes: number | null; folder_id: string | null; folder_name: string | null; created_at: string | Date }>(
    await db.execute(sql`
      SELECT l.id AS link_id, doc.id AS document_id, doc.title, doc.file_name, doc.mime_type, doc.size_bytes,
             l.folder_id, f.name AS folder_name, l.created_at
        FROM data_room_documents l
        JOIN documents doc ON doc.id = l.document_id AND doc.organization_id = l.organization_id AND doc.status = 'active'
        LEFT JOIN data_room_folders f ON f.id = l.folder_id AND f.room_id = l.room_id
       WHERE l.room_id = ${g.roomId} AND l.organization_id = ${g.organizationId}
       ORDER BY f.sort_order NULLS LAST, f.name NULLS LAST, doc.title`));
  return rows.map((r) => ({
    linkId: r.link_id, documentId: r.document_id, title: r.title, fileName: r.file_name, mimeType: r.mime_type,
    sizeBytes: r.size_bytes, folderId: r.folder_id, folderName: r.folder_name, addedAt: new Date(r.created_at),
  }));
}

async function logView(g: ResolvedGrant, action: "open" | "download" | "room_open", documentId: string | null, ctx: RequestCtx) {
  const db = getDb();
  if (!db) return;
  await db.execute(sql`
    INSERT INTO data_room_views (organization_id, room_id, grant_id, document_id, action, viewer_label, ip, user_agent)
    VALUES (${g.organizationId}, ${g.roomId}, ${g.grantId}, ${documentId}, ${action}, ${g.viewerLabel}, ${ctx.ip}, ${ctx.userAgent?.slice(0, 400) ?? null})`);
}

export type RoomViewResult =
  | { ok: true; grant: ResolvedGrant; ndaRequired: boolean; documents: RoomDocView[] }
  | ResolveFail;

/** Open the room page. Document list is withheld until the NDA is accepted. */
export async function openRoom(ref: GrantRef, ctx: RequestCtx): Promise<RoomViewResult> {
  const res = await resolveGrant(ref);
  if (!res.ok) return res;
  const g = res.grant;
  if (needsNda(g.room, g)) return { ok: true, grant: g, ndaRequired: true, documents: [] };
  const db = getDb();
  if (db) {
    // One room_open per grant per 10 minutes keeps the log readable.
    const recent = rowsOf<{ n: number }>(await db.execute(sql`
      SELECT count(*)::int AS n FROM data_room_views
       WHERE grant_id = ${g.grantId} AND organization_id = ${g.organizationId} AND action = 'room_open'
         AND created_at > now() - interval '10 minutes'`));
    if ((recent[0]?.n ?? 0) === 0) await logView(g, "room_open", null, ctx);
  }
  return { ok: true, grant: g, ndaRequired: false, documents: await listRoomDocuments(g) };
}

export type AcceptNdaResult = { ok: true } | { ok: false; error: string };
export async function acceptNda(ref: GrantRef, typedName: string, consent: boolean, ctx: RequestCtx): Promise<AcceptNdaResult> {
  const res = await resolveGrant(ref);
  if (!res.ok) return { ok: false, error: "This link is no longer valid." };
  const v = validateNdaAck(typedName, consent);
  if (!v.ok) return v;
  const db = getDb();
  if (!db) return { ok: false, error: "Database unavailable" };
  const g = res.grant;
  // First acceptance wins; later calls never overwrite the evidence.
  await db.execute(sql`
    UPDATE data_room_grants
       SET nda_accepted_at = now(), nda_signed_name = ${v.name}, nda_text_hash = ${hashNdaText(g.room.ndaText)},
           nda_ip = ${ctx.ip}, nda_user_agent = ${ctx.userAgent?.slice(0, 400) ?? null}
     WHERE id = ${g.grantId} AND organization_id = ${g.organizationId} AND nda_accepted_at IS NULL`);
  return { ok: true };
}

export type ServeResult =
  | { ok: true; url: string }
  | { ok: false; code: "not_found" | "revoked" | "expired" | "archived" | "nda_required" | "unavailable"; error: string };

const MESSAGES: Record<string, string> = {
  not_found: "Not found.", revoked: "Access to this data room has been revoked.", expired: "This access link has expired.",
  archived: "This data room is closed.", nda_required: "Accept the confidentiality terms first.", unavailable: "This file is not available.",
};
const fail = (code: Extract<ServeResult, { ok: false }>["code"]): ServeResult => ({ ok: false, code, error: MESSAGES[code] });

/** Grant + NDA + membership checks, view log, then a short-lived signed URL. */
export async function serveDocument(ref: GrantRef, documentId: string, action: "open" | "download", ctx: RequestCtx): Promise<ServeResult> {
  if (!UUID.test(documentId)) return fail("not_found");
  const res = await resolveGrant(ref);
  if (!res.ok) return fail(res.reason);
  const g = res.grant;
  if (needsNda(g.room, g)) return fail("nda_required");
  const db = getDb();
  if (!db) return fail("unavailable");
  const rows = rowsOf<{ bucket: string | null; path: string | null; file_name: string | null; title: string }>(await db.execute(sql`
    SELECT doc.storage_bucket AS bucket, doc.storage_path AS path, doc.file_name, doc.title
      FROM data_room_documents l
      JOIN documents doc ON doc.id = l.document_id AND doc.organization_id = l.organization_id AND doc.status = 'active'
     WHERE l.room_id = ${g.roomId} AND l.organization_id = ${g.organizationId} AND l.document_id = ${documentId}
     LIMIT 1`));
  const doc = rows[0];
  if (!doc) return fail("not_found");
  if (!doc.bucket || !doc.path) return fail("unavailable");
  const downloadName = action === "download"
    ? watermarkedFileName(doc.file_name ?? doc.title, g.ndaSignedName ?? g.viewerLabel, g.room.watermark)
    : undefined;
  const signed = await signer({ bucket: doc.bucket, path: doc.path, ttlSeconds: SIGNED_URL_TTL_SECONDS, downloadName });
  if (!signed.ok) return fail("unavailable");
  await logView(g, action, documentId, ctx);
  return { ok: true, url: signed.url };
}

// ---- investor portal listing ---------------------------------------------------------

export interface InvestorRoomRow { roomId: string; name: string; projectName: string | null; ndaAccepted: boolean; ndaRequired: boolean; expiresAt: Date | null; docCount: number }

/** Rooms with a live (not revoked / expired / archived) grant for THIS investor. */
export async function listRoomsForInvestor(investorId: string): Promise<InvestorRoomRow[]> {
  const db = getDb();
  if (!db || !UUID.test(investorId)) return [];
  const rows = rowsOf<{ room_id: string; name: string; project_name: string | null; nda_accepted_at: string | null; nda_required: boolean; expires_at: string | null; doc_count: number }>(await db.execute(sql`
    SELECT r.id AS room_id, r.name, p.name AS project_name, g.nda_accepted_at, r.nda_required, g.expires_at,
           (SELECT count(*)::int FROM data_room_documents l JOIN documents doc ON doc.id = l.document_id AND doc.organization_id = l.organization_id AND doc.status = 'active'
             WHERE l.room_id = r.id AND l.organization_id = r.organization_id) AS doc_count
      FROM data_room_grants g
      JOIN data_rooms r ON r.id = g.room_id AND r.organization_id = g.organization_id AND r.status = 'active'
      JOIN investors i ON i.id = g.investor_id AND i.organization_id = r.organization_id
      LEFT JOIN projects p ON p.id = r.project_id AND p.organization_id = r.organization_id
     WHERE g.investor_id = ${investorId} AND g.revoked_at IS NULL
       AND (g.expires_at IS NULL OR g.expires_at > now())
     ORDER BY r.name`));
  return rows.map((r) => ({
    roomId: r.room_id, name: r.name, projectName: r.project_name, ndaAccepted: !!r.nda_accepted_at,
    ndaRequired: r.nda_required, expiresAt: d(r.expires_at), docCount: r.doc_count,
  }));
}

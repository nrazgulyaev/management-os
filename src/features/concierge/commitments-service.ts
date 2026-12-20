import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { aiExecute } from "@/lib/ai/execute";
import { getAIProvider } from "@/lib/ai/providers";
import {
  AI_SYSTEM_PROMPT,
  aiUserPrompt,
  extractCommitmentsHeuristic,
  parseAiCommitments,
  type CommitmentStatus,
  type ExtractedCommitment,
} from "./commitments-pure";

/**
 * Extraction + reads for concierge commitments. EVERY query is scoped by the
 * caller-supplied organization id (session / job loop — never client input).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface StaffMessage {
  kind: "concierge" | "thread";
  id: string;
  text: string;
  sentAt: Date;
  sessionId: string | null;
  threadId: string | null;
  bookingId: string | null;
  staffUserId: string | null;
}

export interface ScanOptions {
  sinceDays?: number;
  limit?: number;
  /** false = heuristic only (also forced when no AI provider is configured). */
  useAi?: boolean;
  maxAiCalls?: number;
  now?: Date;
}
export interface ScanResult {
  scanned: number;
  created: number;
  aiMessages: number;
  heuristicMessages: number;
  aiConfigured: boolean;
}

function aiAvailable(): boolean {
  try {
    return getAIProvider().name !== "dry-run";
  } catch {
    return false;
  }
}

async function loadUnscanned(org: string, since: Date, limit: number): Promise<StaffMessage[]> {
  const db = getDb();
  if (!db) return [];
  const a = rowsOf<{ id: string; content: string; created_at: Date; session_id: string; booking_id: string | null; staff: string | null }>(
    await db.execute(sql`
      SELECT m.id::text AS id, m.content, m.created_at, s.id::text AS session_id,
             s.booking_id::text AS booking_id, m.tool_context_json->>'staffUserId' AS staff
        FROM guest_ai_concierge_messages m
        JOIN guest_ai_concierge_sessions s ON s.id = m.session_id AND s.organization_id = ${org}
       WHERE m.role = 'assistant' AND m.model = 'staff'
         AND m.created_at >= ${since}
         AND NOT EXISTS (SELECT 1 FROM concierge_commitment_scans c
                          WHERE c.organization_id = ${org} AND c.source_kind = 'concierge' AND c.source_message_id = m.id)
       ORDER BY m.created_at LIMIT ${limit}`),
  );
  const b = rowsOf<{ id: string; text: string; sent_at: Date; thread_id: string; staff: string | null }>(
    await db.execute(sql`
      SELECT m.id::text AS id, m.content_text AS text, coalesce(m.sent_at, m.created_at) AS sent_at,
             m.thread_id::text AS thread_id, m.sender_user_id::text AS staff
        FROM conversation_messages m
       WHERE m.organization_id = ${org} AND m.direction = 'outbound'
         AND m.sender_user_id IS NOT NULL AND m.content_text IS NOT NULL
         AND coalesce(m.sent_at, m.created_at) >= ${since}
         AND NOT EXISTS (SELECT 1 FROM concierge_commitment_scans c
                          WHERE c.organization_id = ${org} AND c.source_kind = 'thread' AND c.source_message_id = m.id)
       ORDER BY m.created_at LIMIT ${limit}`),
  );
  return [
    ...a.map((r): StaffMessage => ({
      kind: "concierge", id: r.id, text: r.content, sentAt: new Date(r.created_at),
      sessionId: r.session_id, threadId: null, bookingId: r.booking_id, staffUserId: r.staff,
    })),
    ...b.map((r): StaffMessage => ({
      kind: "thread", id: r.id, text: r.text, sentAt: new Date(r.sent_at),
      sessionId: null, threadId: r.thread_id, bookingId: null, staffUserId: r.staff,
    })),
  ];
}

async function extractOne(
  org: string,
  msg: StaffMessage,
  allowAi: boolean,
): Promise<{ items: ExtractedCommitment[]; method: "ai" | "heuristic" }> {
  if (allowAi) {
    try {
      const exec = await aiExecute({
        organizationId: org,
        assistantKey: "concierge_commitments",
        runType: "scheduled",
        inputSummary: "Concierge commitment extraction",
        messages: [
          { role: "system", content: AI_SYSTEM_PROMPT },
          { role: "user", content: aiUserPrompt(msg.text, msg.sentAt) },
        ],
        maxTokens: 400,
        temperature: 0,
        timeoutMs: 20_000,
      });
      if (exec.ok) {
        const parsed = parseAiCommitments(exec.response.content);
        if (parsed) return { items: parsed, method: "ai" };
      }
    } catch {
      /* fall through to heuristic */
    }
  }
  return { items: extractCommitmentsHeuristic(msg.text, msg.sentAt), method: "heuristic" };
}

/** Scan recent unscanned staff outbound messages of ONE org. Idempotent. */
export async function scanOrgCommitments(organizationId: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const db = getDb();
  const res: ScanResult = { scanned: 0, created: 0, aiMessages: 0, heuristicMessages: 0, aiConfigured: false };
  if (!db) return res;
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (opts.sinceDays ?? 3) * 86_400_000);
  const aiOn = (opts.useAi ?? true) && aiAvailable();
  res.aiConfigured = aiOn;
  let aiBudget = opts.maxAiCalls ?? 50;

  const msgs = await loadUnscanned(organizationId, since, opts.limit ?? 200);
  for (const msg of msgs) {
    res.scanned++;
    const { items, method } = await extractOne(organizationId, msg, aiOn && aiBudget > 0);
    if (method === "ai") { aiBudget--; res.aiMessages++; } else res.heuristicMessages++;

    // Re-verify every link belongs to this org before storing it.
    let bookingId: string | null = null, guestId: string | null = null, villaId: string | null = null;
    if (msg.bookingId && UUID.test(msg.bookingId)) {
      const [bk] = rowsOf<{ id: string; guest_id: string | null; villa_id: string }>(
        await db.execute(sql`SELECT id::text AS id, guest_id::text AS guest_id, villa_id::text AS villa_id
                               FROM bookings WHERE id = ${msg.bookingId} AND organization_id = ${organizationId}`),
      );
      if (bk) { bookingId = bk.id; guestId = bk.guest_id; villaId = bk.villa_id; }
    }
    let owner: string | null = null;
    if (msg.staffUserId && UUID.test(msg.staffUserId)) {
      const [u] = rowsOf<{ id: string }>(
        await db.execute(sql`SELECT id::text AS id FROM app_users WHERE id = ${msg.staffUserId} AND organization_id = ${organizationId}`),
      );
      owner = u?.id ?? null;
    }

    for (const [seq, it] of items.entries()) {
      const ins = rowsOf<{ id: string }>(
        await db.execute(sql`
          INSERT INTO concierge_commitments
            (organization_id, source_kind, source_message_id, seq, session_id, thread_id, booking_id, guest_id, villa_id,
             text, due_at, owner_user_id, confidence, extracted_by)
          VALUES (${organizationId}, ${msg.kind}, ${msg.id}, ${seq}, ${msg.sessionId}, ${msg.threadId}, ${bookingId}, ${guestId}, ${villaId},
                  ${it.text}, ${it.dueAt}, ${owner}, ${it.confidence}, ${it.extractedBy})
          ON CONFLICT (organization_id, source_kind, source_message_id, seq) DO NOTHING
          RETURNING id::text AS id`),
      );
      res.created += ins.length;
    }
    await db.execute(sql`
      INSERT INTO concierge_commitment_scans (organization_id, source_kind, source_message_id, method, found)
      VALUES (${organizationId}, ${msg.kind}, ${msg.id}, ${method}, ${items.length})
      ON CONFLICT DO NOTHING`);
  }
  return res;
}

export interface CommitmentRow {
  id: string;
  text: string;
  dueAt: string | null;
  status: CommitmentStatus;
  confidence: number;
  extractedBy: "ai" | "heuristic";
  ownerName: string | null;
  bookingId: string | null;
  bookingCode: string | null;
  sessionId: string | null;
  createdAt: string;
}

async function listWhere(org: string, filter: ReturnType<typeof sql>, limit = 50): Promise<CommitmentRow[]> {
  const db = getDb();
  if (!db) return [];
  const rows = rowsOf<{
    id: string; text: string; due_at: Date | null; status: string; confidence: string; extracted_by: string;
    owner_name: string | null; booking_id: string | null; booking_code: string | null; session_id: string | null; created_at: Date;
  }>(
    await db.execute(sql`
      SELECT c.id::text AS id, c.text, c.due_at, c.status, c.confidence::text AS confidence, c.extracted_by,
             u.full_name AS owner_name, c.booking_id::text AS booking_id, b.booking_code,
             c.session_id::text AS session_id, c.created_at
        FROM concierge_commitments c
        LEFT JOIN app_users u ON u.id = c.owner_user_id AND u.organization_id = ${org}
        LEFT JOIN bookings b ON b.id = c.booking_id AND b.organization_id = ${org}
       WHERE c.organization_id = ${org} AND ${filter}
       ORDER BY (c.status = 'open') DESC, c.due_at NULLS LAST, c.created_at DESC
       LIMIT ${limit}`),
  );
  return rows.map((r) => ({
    id: r.id, text: r.text, dueAt: r.due_at ? new Date(r.due_at).toISOString() : null,
    status: r.status as CommitmentStatus, confidence: Number(r.confidence),
    extractedBy: r.extracted_by as "ai" | "heuristic", ownerName: r.owner_name,
    bookingId: r.booking_id, bookingCode: r.booking_code, sessionId: r.session_id,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

export async function listCommitmentsForBooking(org: string, bookingId: string) {
  return listWhere(org, sql`c.booking_id = ${bookingId}`);
}
export async function listCommitmentsForSession(org: string, sessionId: string) {
  return listWhere(org, sql`c.session_id = ${sessionId}`);
}

/** Org-scoped status change. Returns false when the row is not in this org. */
export async function setCommitmentStatus(
  org: string,
  id: string,
  status: CommitmentStatus,
  userId: string | null,
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const rows = rowsOf<{ id: string }>(
    await db.execute(sql`
      UPDATE concierge_commitments
         SET status = ${status},
             resolved_at = CASE WHEN ${status} = 'open' THEN NULL ELSE now() END,
             resolved_by = CASE WHEN ${status} = 'open' THEN NULL ELSE ${userId}::uuid END,
             updated_at = now()
       WHERE id = ${id} AND organization_id = ${org}
       RETURNING id::text AS id`),
  );
  return rows.length > 0;
}

/** Is this booking / session in the org? (used by actions before reads) */
export async function bookingInOrg(org: string, bookingId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  return rowsOf(await db.execute(sql`SELECT 1 FROM bookings WHERE id = ${bookingId} AND organization_id = ${org}`)).length > 0;
}
export async function sessionInOrg(org: string, sessionId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  return rowsOf(await db.execute(sql`SELECT 1 FROM guest_ai_concierge_sessions WHERE id = ${sessionId} AND organization_id = ${org}`)).length > 0;
}

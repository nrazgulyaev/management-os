import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { recordAuditEvent } from "@/features/audit/services";
import { buildOpsCodeRandom } from "@/features/operations/codes";
import { AI_DRAFT_KINDS, type AiDraftKind } from "./kinds";

/**
 * Human review of AI drafts (docs/AI-WRITE-SAFETY.md). Org and actor are passed
 * in by the caller (the "use server" wrapper resolves them from the session).
 * Approval is the ONLY place a draft becomes a real record, it re-checks
 * ownership of every referenced id, and it is claimed atomically so a double
 * click cannot create two records.
 */

export interface AiDraftRow {
  id: string;
  kind: string;
  toolName: string;
  status: string;
  summary: string;
  payload: Record<string, unknown>;
  createdVia: string;
  createdAt: string;
  reviewedAt: string | null;
  resultEntityType: string | null;
  resultEntityId: string | null;
}

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}

export async function listAiDrafts(
  organizationId: string,
  opts: { kinds?: ReadonlyArray<string>; limit?: number } = {},
): Promise<AiDraftRow[]> {
  const kinds = (opts.kinds ?? AI_DRAFT_KINDS) as ReadonlyArray<string>;
  const rows = rowsOf<{
    id: string; kind: string; tool_name: string; status: string; summary: string; payload: Record<string, unknown>;
    created_via: string; created_at: string; reviewed_at: string | null; result_entity_type: string | null; result_entity_id: string | null;
  }>(
    await db().execute(sql`
      SELECT id, kind, tool_name, status, summary, payload, created_via, created_at::text AS created_at,
             reviewed_at::text AS reviewed_at, result_entity_type, result_entity_id
        FROM ai_drafts
       WHERE organization_id = ${organizationId}
         AND kind IN (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})
       ORDER BY (status = 'pending') DESC, created_at DESC
       LIMIT ${opts.limit ?? 100}`),
  );
  return rows.map((r) => ({
    id: r.id, kind: r.kind, toolName: r.tool_name, status: r.status, summary: r.summary, payload: r.payload,
    createdVia: r.created_via, createdAt: r.created_at, reviewedAt: r.reviewed_at,
    resultEntityType: r.result_entity_type, resultEntityId: r.result_entity_id,
  }));
}

export async function loadDraftKind(organizationId: string, id: string): Promise<AiDraftKind | null> {
  const [r] = rowsOf<{ kind: string }>(
    await db().execute(sql`SELECT kind FROM ai_drafts WHERE id = ${id} AND organization_id = ${organizationId}`),
  );
  return r && (AI_DRAFT_KINDS as ReadonlyArray<string>).includes(r.kind) ? (r.kind as AiDraftKind) : null;
}

export type ReviewResult = { ok: true; entityType?: string; entityId?: string } | { ok: false; error: string };

export async function approveAiDraft(args: { organizationId: string; userId: string | null; draftId: string }): Promise<ReviewResult> {
  const { organizationId: org, userId, draftId } = args;
  // Atomic claim: only one caller can move pending -> approved.
  const [d] = rowsOf<{ id: string; kind: string; payload: Record<string, unknown> }>(
    await db().execute(sql`
      UPDATE ai_drafts SET status = 'approved', reviewed_by_user_id = ${userId}, reviewed_at = now(), updated_at = now()
       WHERE id = ${draftId} AND organization_id = ${org} AND status = 'pending'
       RETURNING id, kind, payload`),
  );
  if (!d) return { ok: false, error: "Draft not found or already reviewed." };

  const revert = async (error: string): Promise<ReviewResult> => {
    await db().execute(sql`
      UPDATE ai_drafts SET status = 'pending', reviewed_by_user_id = NULL, reviewed_at = NULL, updated_at = now()
       WHERE id = ${draftId} AND organization_id = ${org}`);
    return { ok: false, error };
  };

  try {
    let entityType: string | undefined;
    let entityId: string | undefined;
    const p = d.payload as Record<string, string | null>;

    if (d.kind === "maintenance_ticket") {
      // Villa must still belong to this org.
      const [v] = rowsOf<{ id: string }>(
        await db().execute(sql`
          SELECT v.id FROM villas v JOIN projects pr ON pr.id = v.project_id
           WHERE v.id = ${p.villa_id} AND pr.organization_id = ${org}`),
      );
      if (!v) return await revert("The villa no longer exists in this organization.");
      const [t] = rowsOf<{ id: string }>(
        await db().execute(sql`
          INSERT INTO maintenance_tickets (ticket_code, villa_id, title, description, issue_category, severity, owner_chargeable, reported_by)
          VALUES (${buildOpsCodeRandom("MNT")}, ${v.id}, ${p.title}, ${p.description}, ${p.category}, ${p.severity ?? "p2"}, false, ${userId})
          RETURNING id`),
      );
      entityType = "maintenance_ticket";
      entityId = t.id;
    } else if (d.kind === "lead_followup") {
      const [l] = rowsOf<{ id: string }>(
        await db().execute(sql`SELECT id FROM leads WHERE id = ${p.lead_id} AND organization_id = ${org}`),
      );
      if (!l) return await revert("The lead no longer exists in this organization.");
      const [t] = rowsOf<{ id: string }>(
        await db().execute(sql`
          INSERT INTO crm_tasks (organization_id, subject_type, subject_id, title, body, due_at, priority, assignee_user_id, created_by_app_user_id)
          VALUES (${org}, 'lead', ${l.id}, ${p.title}, ${p.notes}, ${p.due_date ? sql`${p.due_date}::timestamptz` : sql`NULL`},
                  ${p.priority ?? "normal"}, ${userId}, ${userId})
          RETURNING id`),
      );
      entityType = "crm_task";
      entityId = t.id;
    } else if (d.kind === "thread_reply") {
      // Text only: nothing is created or sent. Approval = "a person accepted this wording".
      const [t] = rowsOf<{ id: string }>(
        await db().execute(sql`SELECT id FROM conversation_threads WHERE id = ${p.thread_id} AND organization_id = ${org}`),
      );
      if (!t) return await revert("The conversation no longer exists in this organization.");
    } else {
      return await revert("Unknown draft kind.");
    }

    await db().execute(sql`
      UPDATE ai_drafts SET result_entity_type = ${entityType ?? null}, result_entity_id = ${entityId ?? null}
       WHERE id = ${draftId} AND organization_id = ${org}`);
    await recordAuditEvent({
      organizationId: org,
      actorUserId: userId,
      action: "ai_draft.approve",
      entityType: "ai_draft",
      entityId: draftId,
      after: { kind: d.kind, resultEntityType: entityType ?? null, resultEntityId: entityId ?? null },
      metadata: { draftOrigin: "ai" },
    });
    return { ok: true, entityType, entityId };
  } catch (err) {
    console.error("[ai-drafts] approve failed", err);
    return await revert("Could not apply the draft. Nothing was created.");
  }
}

export async function rejectAiDraft(args: { organizationId: string; userId: string | null; draftId: string }): Promise<ReviewResult> {
  const [d] = rowsOf<{ id: string; kind: string }>(
    await db().execute(sql`
      UPDATE ai_drafts SET status = 'rejected', reviewed_by_user_id = ${args.userId}, reviewed_at = now(), updated_at = now()
       WHERE id = ${args.draftId} AND organization_id = ${args.organizationId} AND status = 'pending'
       RETURNING id, kind`),
  );
  if (!d) return { ok: false, error: "Draft not found or already reviewed." };
  await recordAuditEvent({
    organizationId: args.organizationId,
    actorUserId: args.userId,
    action: "ai_draft.reject",
    entityType: "ai_draft",
    entityId: d.id,
    after: { kind: d.kind },
    metadata: { draftOrigin: "ai" },
  });
  return { ok: true };
}

import "server-only";

import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { recordAuditEvent } from "@/features/audit/services";
import { defineDraftTool, ToolError, type AnyDraftToolDefinition, type ToolContext } from "./core";
import { MAINTENANCE_CATEGORIES } from "../drafts/kinds";

/**
 * DRAFT tools (docs/AI-WRITE-SAFETY.md). Each only INSERTS a pending row into
 * ai_drafts; a person approves or rejects it in the app, and only approval
 * creates the real record. None of them can send anything, touch money/prices/
 * permissions, or set an organization (org = ctx.organizationId, every id the
 * model supplies is ownership-checked in prepare()).
 */

function db() {
  const d = getDb();
  if (!d) throw new Error("Database unavailable");
  return d;
}

const clean = (s: string) => s.replace(/\u0000/g, "").trim();

async function lookup(ctx: ToolContext, key: string) {
  const [r] = rowsOf<{ id: string; payload_hash: string; status: string }>(
    await db().execute(sql`
      SELECT id, payload_hash, status FROM ai_drafts
       WHERE organization_id = ${ctx.organizationId} AND idempotency_key = ${key}`),
  );
  return r ? { id: r.id, payloadHash: r.payload_hash, status: r.status } : null;
}

function makeCommit(toolName: string, kind: string) {
  return async (
    ctx: ToolContext,
    args: { key: string; hash: string; payload: Record<string, unknown>; summary: string },
  ) => {
    const actorUserId = ctx.actor?.userId ?? (ctx.principal.kind === "user" ? ctx.principal.userId : null);
    const via = ctx.principal.kind === "mcp" ? "mcp" : "app";
    return db().transaction(async (tx) => {
      const [ins] = rowsOf<{ id: string }>(
        await tx.execute(sql`
          INSERT INTO ai_drafts (organization_id, kind, tool_name, idempotency_key, payload_hash, payload, summary,
                                 created_via, created_by_user_id, source_ref)
          VALUES (${ctx.organizationId}, ${kind}, ${toolName}, ${args.key}, ${args.hash},
                  ${JSON.stringify(args.payload)}::jsonb, ${args.summary}, ${via},
                  ${actorUserId && /^[0-9a-f-]{36}$/i.test(actorUserId) ? actorUserId : null}, ${ctx.actor?.ref ?? null})
          ON CONFLICT (organization_id, idempotency_key) DO NOTHING
          RETURNING id`),
      );
      if (!ins) {
        const [ex] = rowsOf<{ id: string; payload_hash: string }>(
          await tx.execute(sql`
            SELECT id, payload_hash FROM ai_drafts
             WHERE organization_id = ${ctx.organizationId} AND idempotency_key = ${args.key}`),
        );
        return { id: ex?.id ?? "", created: false, payloadHash: ex?.payload_hash };
      }
      await recordAuditEvent(
        {
          organizationId: ctx.organizationId,
          actorUserId: actorUserId && /^[0-9a-f-]{36}$/i.test(actorUserId) ? actorUserId : null,
          action: "ai_draft.create",
          entityType: "ai_draft",
          entityId: ins.id,
          after: { kind, summary: args.summary, status: "pending" },
          metadata: {
            actor: "ai",
            via: "ai",
            tool: toolName,
            channel: ctx.principal.kind,
            principal: { via: ctx.actor?.via ?? null, ref: ctx.actor?.ref ?? null },
            payloadHash: args.hash,
          },
          ipAddress: null,
          userAgent: null,
        },
        { tx },
      );
      return { id: ins.id, created: true };
    });
  };
}

const uuid = (what: string) => z.string().uuid().describe(`${what} (uuid, from the matching list_* tool).`);

export const DRAFT_TOOL_DEFINITIONS: ReadonlyArray<AnyDraftToolDefinition> = [
  defineDraftTool({
    name: "draft_maintenance_ticket",
    title: "Draft a maintenance ticket",
    description:
      "Propose a maintenance ticket for a villa. Creates a DRAFT only: a person reviews and approves it in Arconique OS (AI drafts) before any ticket exists. Never sets cost or owner charges. First call without confirm to preview.",
    product: "mgmt",
    permissions: ["maintenance.write"],
    draftKind: "maintenance_ticket",
    inputShape: {
      villa_id: uuid("Villa"),
      title: z.string().min(3).max(160),
      description: z.string().max(2000).optional(),
      category: z.enum(MAINTENANCE_CATEGORIES).describe("Issue category."),
      severity: z.enum(["p0", "p1", "p2", "p3"]).optional().describe("p0 = emergency ... p3 = low. Default p2."),
    },
    prepare: async (ctx, input) => {
      const i = input as { villa_id: string; title: string; description?: string; category: string; severity?: string };
      const [v] = rowsOf<{ id: string; unit_code: string | null; name: string | null }>(
        await db().execute(sql`
          SELECT v.id, v.unit_code, v.name FROM villas v JOIN projects p ON p.id = v.project_id
           WHERE v.id = ${i.villa_id} AND p.organization_id = ${ctx.organizationId}`),
      );
      if (!v) throw new ToolError("invalid_input", "villa_id: villa not found in this organization.");
      const payload = {
        villa_id: v.id,
        villa: v.unit_code ?? v.name ?? null,
        title: clean(i.title),
        description: i.description ? clean(i.description) : null,
        category: i.category,
        severity: i.severity ?? "p2",
      };
      return { payload, summary: `Maintenance ticket (${payload.severity}, ${payload.category}) for ${payload.villa ?? "villa"}: ${payload.title}` };
    },
    lookup,
    commit: makeCommit("draft_maintenance_ticket", "maintenance_ticket"),
  }),

  defineDraftTool({
    name: "draft_thread_reply",
    title: "Draft a reply to an inbox conversation",
    description:
      "Write a reply for a guest / contact conversation in the unified inbox. Saved as a DRAFT for a person to copy and send themselves; nothing is ever sent by this tool. First call without confirm to preview.",
    product: "both",
    permissions: ["crm_tasks.write"],
    draftKind: "thread_reply",
    inputShape: {
      thread_id: uuid("Inbox conversation"),
      text: z.string().min(2).max(2000).describe("The proposed reply text."),
    },
    prepare: async (ctx, input) => {
      const i = input as { thread_id: string; text: string };
      const [t] = rowsOf<{ id: string; subject: string | null; primary_channel: string | null }>(
        await db().execute(sql`
          SELECT id, subject, primary_channel FROM conversation_threads
           WHERE id = ${i.thread_id} AND organization_id = ${ctx.organizationId}`),
      );
      if (!t) throw new ToolError("invalid_input", "thread_id: conversation not found in this organization.");
      const payload = { thread_id: t.id, subject: t.subject, channel: t.primary_channel, text: clean(i.text) };
      return { payload, summary: `Reply draft for conversation "${t.subject ?? t.id.slice(0, 8)}" (${payload.text.length} chars)` };
    },
    lookup,
    commit: makeCommit("draft_thread_reply", "thread_reply"),
  }),

  defineDraftTool({
    name: "draft_lead_followup",
    title: "Draft a follow-up task on a lead",
    description:
      "Propose a follow-up task on a sales lead (Development OS). Creates a DRAFT only: a person approves it in Arconique OS before the task exists. First call without confirm to preview.",
    product: "dev",
    permissions: ["crm_tasks.write"],
    draftKind: "lead_followup",
    inputShape: {
      lead_id: uuid("Lead"),
      title: z.string().min(3).max(160),
      notes: z.string().max(2000).optional(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional(),
      priority: z.enum(["low", "normal", "high"]).optional(),
    },
    prepare: async (ctx, input) => {
      const i = input as { lead_id: string; title: string; notes?: string; due_date?: string; priority?: string };
      const [l] = rowsOf<{ id: string; lead_code: string }>(
        await db().execute(sql`
          SELECT id, lead_code FROM leads WHERE id = ${i.lead_id} AND organization_id = ${ctx.organizationId}`),
      );
      if (!l) throw new ToolError("invalid_input", "lead_id: lead not found in this organization.");
      if (i.due_date && Number.isNaN(Date.parse(i.due_date))) throw new ToolError("invalid_input", "due_date: not a valid date.");
      const payload = {
        lead_id: l.id,
        lead_code: l.lead_code,
        title: clean(i.title),
        notes: i.notes ? clean(i.notes) : null,
        due_date: i.due_date ?? null,
        priority: i.priority ?? "normal",
      };
      return { payload, summary: `Follow-up on lead ${l.lead_code}: ${payload.title}${payload.due_date ? ` (due ${payload.due_date})` : ""}` };
    },
    lookup,
    commit: makeCommit("draft_lead_followup", "lead_followup"),
  }),
];

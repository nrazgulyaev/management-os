import { pgTable, uuid, text, jsonb, timestamp, index, unique } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";

/**
 * Review queue for AI-created drafts (migration 0225, docs/AI-WRITE-SAFETY.md).
 * AI draft tools only insert here; a human approval creates the real record.
 */
export const aiDrafts = pgTable(
  "ai_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** maintenance_ticket | lead_followup | thread_reply */
    kind: text("kind").notNull(),
    toolName: text("tool_name").notNull(),
    /** pending | approved | rejected */
    status: text("status").notNull().default("pending"),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    payload: jsonb("payload").notNull(),
    summary: text("summary").notNull(),
    /** mcp | app */
    createdVia: text("created_via").notNull().default("mcp"),
    createdByUserId: uuid("created_by_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    sourceRef: text("source_ref"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    resultEntityType: text("result_entity_type"),
    resultEntityId: uuid("result_entity_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("ai_drafts_org_key_uq").on(t.organizationId, t.idempotencyKey),
    index("ai_drafts_org_status_idx").on(t.organizationId, t.status, t.createdAt),
  ],
);

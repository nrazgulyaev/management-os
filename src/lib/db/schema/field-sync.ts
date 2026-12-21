/** Offline field sync idempotency receipts (migration 0241). */
import { pgTable, uuid, text, jsonb, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";

export const fieldOpReceipts = pgTable(
  "field_op_receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    clientOpId: uuid("client_op_id").notNull(),
    kind: text("kind").notNull(),
    actorUserId: uuid("actor_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    /** pending | done */
    status: text("status").notNull().default("pending"),
    result: jsonb("result"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => ({ opUq: uniqueIndex("field_op_receipts_org_op_uq").on(t.organizationId, t.clientOpId) }),
);

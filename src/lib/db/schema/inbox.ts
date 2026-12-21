import { index, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";

/** Wave 10 (migration 0235): per-org triage state for the management unified inbox. */
export const inboxConversationState = pgTable(
  "inbox_conversation_state",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** thread | concierge | direct | owner */
    kind: text("kind").notNull(),
    sourceId: uuid("source_id").notNull(),
    /** open | snoozed | closed */
    status: text("status").notNull().default("open"),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    assignedToUserId: uuid("assigned_to_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.kind, t.sourceId] }),
    index("inbox_conversation_state_assignee_idx").on(t.organizationId, t.assignedToUserId),
  ],
);

export const inboxConversationNotes = pgTable(
  "inbox_conversation_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    sourceId: uuid("source_id").notNull(),
    authorUserId: uuid("author_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("inbox_conversation_notes_conv_idx").on(t.organizationId, t.kind, t.sourceId, t.createdAt)],
);

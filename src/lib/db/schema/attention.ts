import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";

/**
 * Needs-attention inbox (migration 0212): per-user snooze / dismiss state.
 * `fingerprint` is the item's state when acted on; a changed fingerprint
 * makes the item re-appear.
 */
export const attentionItemStates = pgTable(
  "attention_item_states",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    itemKey: text("item_key").notNull(),
    kind: text("kind").notNull(),
    entityId: uuid("entity_id").notNull(),
    fingerprint: text("fingerprint").notNull().default(""),
    /** snoozed | dismissed */
    action: text("action").notNull(),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attention_item_states_user_key_uidx").on(t.organizationId, t.userId, t.itemKey),
    index("attention_item_states_org_user_idx").on(t.organizationId, t.userId),
  ],
);

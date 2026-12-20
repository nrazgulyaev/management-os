import { date, index, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";
import { contractGroups } from "./sales";

/** Deal Room hand-ticked / custom checklist items (migration 0208). */
export const dealChecklistItems = pgTable(
  "deal_checklist_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    contractGroupId: uuid("contract_group_id")
      .notNull()
      .references(() => contractGroups.id, { onDelete: "cascade" }),
    /** Template key (e.g. 'deed_notary') or 'custom:<uuid>'. */
    itemKey: text("item_key").notNull(),
    /** 'reservation' | 'agreement' | 'payments' | 'deed' | 'handover' */
    stage: text("stage").notNull(),
    /** Only for custom items. */
    label: text("label"),
    dueDate: date("due_date"),
    note: text("note"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: uuid("done_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    unique("deal_checklist_items_group_key_uq").on(t.contractGroupId, t.itemKey),
    index("deal_checklist_items_org_idx").on(t.organizationId, t.contractGroupId),
  ],
);

/** Extra non-working days per org on top of national holidays (migration 0208). */
export const orgClosedDays = pgTable(
  "org_closed_days",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    closedDate: date("closed_date").notNull(),
    name: text("name").notNull(),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.closedDate] })],
);

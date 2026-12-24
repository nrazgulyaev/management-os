/** The working calendar (migration 0252): undo history and per-company switches. */
import { boolean, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { organizations } from "./saas";

const at = (name: string) => timestamp(name, { withTimezone: true });
const person = (name: string) => uuid(name).references(() => appUsers.id, { onDelete: "set null" });

export const calendarChanges = pgTable(
  "calendar_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorUserId: person("actor_user_id"),
    kind: text("kind").$type<"nights" | "block_create" | "block_cancel">().notNull(),
    summary: text("summary").notNull(),
    items: jsonb("items").notNull(),
    createdAt: at("created_at").notNull().defaultNow(),
    undoneAt: at("undone_at"),
    undoneBy: person("undone_by"),
  },
  (t) => [index("calendar_changes_actor_idx").on(t.organizationId, t.actorUserId, t.createdAt.desc())],
);

export const orgWorkTools = pgTable("org_work_tools", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  liveCalendar: boolean("live_calendar").notNull().default(false),
  managerDesk: boolean("manager_desk").notNull().default(false),
  guestInbox: boolean("guest_inbox").notNull().default(false),
  automations: boolean("automations").notNull().default(false),
  ownerWeekly: boolean("owner_weekly").notNull().default(false),
  onlinePayments: boolean("online_payments").notNull().default(false),
  bookingSite: boolean("booking_site").notNull().default(false),
  payoutMatching: boolean("payout_matching").notNull().default(false),
  stayTax: boolean("stay_tax").notNull().default(false),
  updatedBy: person("updated_by"),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

import { boolean, integer, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";
import { operationTasks, taskAttachments, taskChecklistItems } from "./operations";

/** Migration 0264: the cleaner's steps, notes, photo checks and the linen. */

const at = (name: string) => timestamp(name, { withTimezone: true });

export const cleaningProgress = pgTable(
  "cleaning_progress",
  {
    taskId: uuid("task_id").notNull().references(() => operationTasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    acceptedAt: at("accepted_at").notNull().defaultNow(),
    onWayAt: at("on_way_at"),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
);

export const cleaningNotes = pgTable("cleaning_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => operationTasks.id, { onDelete: "cascade" }),
  checklistItemId: uuid("checklist_item_id").references(() => taskChecklistItems.id, { onDelete: "set null" }),
  authorId: uuid("author_id").references(() => appUsers.id, { onDelete: "set null" }),
  kind: text("kind").$type<"note" | "problem">().notNull(),
  body: text("body").notNull(),
  bodyEn: text("body_en"),
  byVoice: boolean("by_voice").notNull().default(false),
  readAt: at("read_at"),
  attempts: smallint("attempts").notNull().default(0),
  madeTaskIds: uuid("made_task_ids").array().notNull().default([]),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const cleaningPhotoChecks = pgTable("cleaning_photo_checks", {
  attachmentId: uuid("attachment_id").primaryKey().references(() => taskAttachments.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => operationTasks.id, { onDelete: "cascade" }),
  verdict: text("verdict").$type<"ok" | "look" | "unclear">(),
  damage: boolean("damage").notNull().default(false),
  finding: text("finding"),
  findingId: text("finding_id"),
  attempts: smallint("attempts").notNull().default(0),
  checkedAt: at("checked_at"),
});

export const linenLoads = pgTable("linen_loads", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  status: text("status").$type<"collecting" | "sent" | "back">().notNull().default("collecting"),
  laundry: text("laundry"),
  sentAt: at("sent_at"),
  sentBy: uuid("sent_by").references(() => appUsers.id, { onDelete: "set null" }),
  backAt: at("back_at"),
  backBy: uuid("back_by").references(() => appUsers.id, { onDelete: "set null" }),
  note: text("note"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const linenLoadItems = pgTable(
  "linen_load_items",
  {
    loadId: uuid("load_id").notNull().references(() => linenLoads.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    quantity: integer("quantity").notNull(),
    backQuantity: integer("back_quantity"),
  },
  (t) => [primaryKey({ columns: [t.loadId, t.kind] })],
);

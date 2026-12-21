import { pgTable, uuid, text, timestamp, boolean, integer, index } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { villas } from "./projects";
import { turnovers } from "./turnovers";
import { appUsers } from "./identity";

/** Wave 10 B — inspection templates, runs and per-item results (migration 0236). */
export const inspectionTemplates = pgTable(
  "inspection_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    isDefault: boolean("is_default").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("inspection_templates_org_idx").on(t.organizationId)],
);

export const inspectionTemplateItems = pgTable(
  "inspection_template_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    templateId: uuid("template_id").notNull().references(() => inspectionTemplates.id, { onDelete: "cascade" }),
    area: text("area").notNull(),
    label: text("label").notNull(),
    severity: text("severity").notNull().default("major"),
    photoRequired: boolean("photo_required").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("inspection_template_items_tpl_idx").on(t.templateId, t.sortOrder)],
);

export const inspections = pgTable(
  "inspections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    turnoverId: uuid("turnover_id").references(() => turnovers.id, { onDelete: "set null" }),
    templateId: uuid("template_id").references(() => inspectionTemplates.id, { onDelete: "set null" }),
    templateName: text("template_name").notNull(),
    kind: text("kind").notNull().default("adhoc"),
    status: text("status").notNull().default("in_progress"),
    inspectorUserId: uuid("inspector_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    reinspectOf: uuid("reinspect_of"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    result: text("result"),
    scorePct: integer("score_pct"),
    itemsTotal: integer("items_total").notNull().default(0),
    itemsFailed: integer("items_failed").notNull().default(0),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("inspections_villa_idx").on(t.villaId),
    index("inspections_turnover_idx").on(t.turnoverId),
  ],
);

export const inspectionItems = pgTable(
  "inspection_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    inspectionId: uuid("inspection_id").notNull().references(() => inspections.id, { onDelete: "cascade" }),
    area: text("area").notNull(),
    label: text("label").notNull(),
    severity: text("severity").notNull().default("major"),
    photoRequired: boolean("photo_required").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    result: text("result").notNull().default("pending"),
    note: text("note"),
    photoBucket: text("photo_bucket"),
    photoPath: text("photo_path"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    maintenanceTicketId: uuid("maintenance_ticket_id"),
    damageReportId: uuid("damage_report_id"),
  },
  (t) => [index("inspection_items_insp_idx").on(t.inspectionId, t.sortOrder)],
);

export type Inspection = typeof inspections.$inferSelect;
export type InspectionItem = typeof inspectionItems.$inferSelect;

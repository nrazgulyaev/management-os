import { bigint, boolean, date, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { buyers } from "./buyers";
import { projects, villas } from "./projects";
import { organizations } from "./saas";

/** Migration 0237 — buyer selections catalog, per-unit choices and pending contract variations. */
export const selectionCategories = pgTable(
  "selection_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    sortOrder: integer("sort_order").notNull().default(0),
    deadline: date("deadline"),
    isArchived: boolean("is_archived").notNull().default(false),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("selection_categories_org_project_idx").on(t.organizationId, t.projectId)],
);

export const selectionOptions = pgTable(
  "selection_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    categoryId: uuid("category_id").notNull().references(() => selectionCategories.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    imageUrl: text("image_url"),
    priceDeltaUsdMinor: bigint("price_delta_usd_minor", { mode: "bigint" }).notNull().default(0n),
    costEstimateUsdMinor: bigint("cost_estimate_usd_minor", { mode: "bigint" }),
    leadTimeDays: integer("lead_time_days"),
    unitTypeIds: uuid("unit_type_ids").array().notNull().default([]),
    sortOrder: integer("sort_order").notNull().default(0),
    isArchived: boolean("is_archived").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("selection_options_category_idx").on(t.categoryId, t.sortOrder)],
);

export const contractVariations = pgTable(
  "contract_variations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    contractGroupId: uuid("contract_group_id"),
    buyerId: uuid("buyer_id").references(() => buyers.id, { onDelete: "set null" }),
    sourceType: text("source_type").notNull().default("selection"),
    sourceId: uuid("source_id"),
    title: text("title").notNull(),
    description: text("description"),
    priceDeltaUsdMinor: bigint("price_delta_usd_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    /** pending_amendment | amended | cancelled */
    status: text("status").notNull().default("pending_amendment"),
    changeOrderId: uuid("change_order_id"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedBy: uuid("resolved_by").references(() => appUsers.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
  },
  (t) => [index("contract_variations_org_status_idx").on(t.organizationId, t.status)],
);

export const unitSelections = pgTable(
  "unit_selections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    buyerId: uuid("buyer_id").notNull().references(() => buyers.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").notNull().references(() => selectionCategories.id, { onDelete: "cascade" }),
    optionId: uuid("option_id").notNull().references(() => selectionOptions.id, { onDelete: "restrict" }),
    priceDeltaUsdMinor: bigint("price_delta_usd_minor", { mode: "bigint" }).notNull().default(0n),
    /** draft | submitted | approved | rejected */
    status: text("status").notNull().default("draft"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => appUsers.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    variationId: uuid("variation_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("unit_selections_villa_category_key").on(t.villaId, t.categoryId)],
);

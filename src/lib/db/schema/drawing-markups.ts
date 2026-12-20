/**
 * Drawing markup + pin-to-sheet (migration 0218). One row per pin / shape,
 * anchored at normalized (0..1) sheet coordinates on a drawing revision.
 * Org-scoped (organization_id + project/drawing/revision chain).
 */
import { pgTable, uuid, text, integer, doublePrecision, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { projects } from "./projects";
import { drawings, drawingRevisions } from "./drawings";
import { appUsers } from "./identity";

export const drawingMarkups = pgTable(
  "drawing_markups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    drawingId: uuid("drawing_id").notNull().references(() => drawings.id, { onDelete: "cascade" }),
    revisionId: uuid("revision_id").notNull().references(() => drawingRevisions.id, { onDelete: "cascade" }),
    page: integer("page").notNull().default(1),
    /** comment | issue | rfi | punch | rect | cloud | arrow | text */
    kind: text("kind").notNull(),
    anchorX: doublePrecision("anchor_x").notNull(),
    anchorY: doublePrecision("anchor_y").notNull(),
    /** Normalized vector JSON (see markup-pure.ts Geometry). */
    geometry: jsonb("geometry").$type<unknown>().notNull().default({}),
    body: text("body"),
    color: text("color").notNull().default("#2563eb"),
    status: text("status").notNull().default("open"),
    linkedEntityType: text("linked_entity_type"),
    linkedEntityId: uuid("linked_entity_id"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    resolvedBy: uuid("resolved_by").references(() => appUsers.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("drawing_markups_revision_idx").on(t.revisionId),
    index("drawing_markups_drawing_idx").on(t.drawingId),
    index("drawing_markups_org_idx").on(t.organizationId),
  ],
);
export type DrawingMarkup = typeof drawingMarkups.$inferSelect;

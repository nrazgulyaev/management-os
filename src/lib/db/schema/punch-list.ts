/** Punch list / snag list (migration 0217). */
import { pgTable, uuid, text, date, integer, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { projects, villas } from "./projects";
import { vendors } from "./site-operations";
import { appUsers } from "./identity";
import { drawings } from "./drawings";
import { documents } from "./documents";

export const punchItems = pgTable(
  "punch_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    code: text("code").notNull(),
    location: text("location"),
    trade: text("trade").notNull().default("other"),
    description: text("description").notNull(),
    /** low | medium | high | critical */
    priority: text("priority").notNull().default("medium"),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    assigneeUserId: uuid("assignee_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    dueDate: date("due_date"),
    /** open | in_progress | ready_for_review | closed */
    status: text("status").notNull().default("open"),
    rejectionReason: text("rejection_reason"),
    rejectedCount: integer("rejected_count").notNull().default(0),
    drawingId: uuid("drawing_id").references(() => drawings.id, { onDelete: "set null" }),
    sheetRef: text("sheet_ref"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Offline create key (migration 0241), unique per org. */
    clientOpId: uuid("client_op_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    codeUq: uniqueIndex("punch_items_org_code_uq").on(t.organizationId, t.code),
    projectStatusIdx: index("punch_items_project_status_idx").on(t.organizationId, t.projectId, t.status),
  }),
);

export const punchItemPhotos = pgTable(
  "punch_item_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id),
    punchItemId: uuid("punch_item_id").notNull().references(() => punchItems.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull().references(() => documents.id),
    /** before | after */
    kind: text("kind").notNull().default("before"),
    caption: text("caption"),
    uploadedBy: uuid("uploaded_by").references(() => appUsers.id, { onDelete: "set null" }),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    /** Offline upload idempotency key (migration 0241), unique per org. */
    clientUploadId: uuid("client_upload_id"),
  },
  (t) => ({ itemIdx: index("punch_item_photos_item_idx").on(t.punchItemId) }),
);

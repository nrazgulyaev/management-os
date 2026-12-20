/** Dev OS photo destinations: site-report photos + project photo inbox (migration 0222). */
import { pgTable, uuid, text, bigint, numeric, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations } from "./saas";
import { projects, villas } from "./projects";
import { siteReports, siteReportPhotos } from "./site-operations";
import { punchItems } from "./punch-list";
import { appUsers } from "./identity";
import { documents } from "./documents";

export const devPhotoUploads = pgTable(
  "dev_photo_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id),
    clientUploadId: uuid("client_upload_id").notNull(),
    targetKind: text("target_kind").notNull(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    siteReportId: uuid("site_report_id").references(() => siteReports.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    location: text("location"),
    caption: text("caption"),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    storageBucket: text("storage_bucket").notNull(),
    storagePath: text("storage_path").notNull(),
    uploadStatus: text("upload_status").notNull().default("pending"),
    takenAt: timestamp("taken_at", { withTimezone: true }),
    gpsLat: numeric("gps_lat", { precision: 10, scale: 7 }),
    gpsLng: numeric("gps_lng", { precision: 10, scale: 7 }),
    documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    siteReportPhotoId: uuid("site_report_photo_id").references(() => siteReportPhotos.id, { onDelete: "set null" }),
    inboxStatus: text("inbox_status"),
    attachedSiteReportId: uuid("attached_site_report_id").references(() => siteReports.id, { onDelete: "set null" }),
    attachedPunchItemId: uuid("attached_punch_item_id").references(() => punchItems.id, { onDelete: "set null" }),
    attachedBy: uuid("attached_by").references(() => appUsers.id, { onDelete: "set null" }),
    attachedAt: timestamp("attached_at", { withTimezone: true }),
    uploadedBy: uuid("uploaded_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
  },
  (t) => ({
    clientUq: uniqueIndex("dev_photo_uploads_client_uidx").on(t.clientUploadId),
    inboxIdx: index("dev_photo_uploads_inbox_idx").on(t.organizationId, t.projectId, t.inboxStatus).where(sql`${t.targetKind} = 'inbox'`),
    reportIdx: index("dev_photo_uploads_report_idx").on(t.siteReportId).where(sql`${t.siteReportId} IS NOT NULL`),
  }),
);

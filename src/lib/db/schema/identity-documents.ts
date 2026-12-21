import {
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appUsers } from "./identity";
import { documents } from "./documents";
import { organizations } from "./saas";

/**
 * Migration 0240 — shared identity-document store (buyer / investor / guest).
 * Files are in a PRIVATE bucket; only masked metadata lives here.
 */
export const identityDocuments = pgTable(
  "identity_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    /** 'buyer' | 'investor' | 'guest' */
    subjectType: text("subject_type").notNull(),
    /** buyers.id | investors.id | bookings.id */
    subjectId: uuid("subject_id").notNull(),
    slot: integer("slot").notNull().default(0),
    /** passport | ktp | kitas | driver_licence | company_deed */
    docType: text("doc_type").notNull(),
    country: text("country"),
    expiryDate: date("expiry_date"),
    numberMasked: text("number_masked"),
    storageBucket: text("storage_bucket").notNull(),
    storagePath: text("storage_path").notNull(),
    fileName: text("file_name"),
    mimeType: text("mime_type"),
    sizeBytes: integer("size_bytes"),
    /** uploaded | submitted | verified | rejected | expired | purged */
    status: text("status").notNull().default("uploaded"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => appUsers.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewReason: text("review_reason"),
    sourceDocumentId: uuid("source_document_id").references(() => documents.id, {
      onDelete: "set null",
    }),
    uploadedBy: uuid("uploaded_by").references(() => appUsers.id, { onDelete: "set null" }),
    purgedAt: timestamp("purged_at", { withTimezone: true }),
    purgeReason: text("purge_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("identity_documents_live_slot_unique")
      .on(t.organizationId, t.subjectType, t.subjectId, t.slot)
      .where(sql`${t.status} <> 'purged'`),
    index("identity_documents_subject_idx").on(t.organizationId, t.subjectType, t.subjectId),
    index("identity_documents_status_idx").on(t.organizationId, t.status),
  ],
);

export const orgIdentityRetention = pgTable("org_identity_retention", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  guestRetentionDays: integer("guest_retention_days").notNull().default(30),
  buyerRetentionDays: integer("buyer_retention_days"),
  investorRetentionDays: integer("investor_retention_days"),
  updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type IdentityDocumentRow = typeof identityDocuments.$inferSelect;

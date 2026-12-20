/**
 * Villa compliance radar (migration 0215) — register for dated obligations
 * that have no home elsewhere + the alert log that makes the daily job idempotent.
 */
import { pgTable, uuid, text, date, integer, timestamp, index, unique } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { villas } from "./projects";
import { staff } from "./payroll";
import { appUsers } from "./identity";

export const complianceItems = pgTable(
  "compliance_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    staffId: uuid("staff_id").references(() => staff.id, { onDelete: "set null" }),
    /** permit | licence | lease | insurance | visa_kitas | contract | tax | other */
    category: text("category").notNull().default("other"),
    title: text("title").notNull(),
    referenceNumber: text("reference_number"),
    issuer: text("issuer"),
    issuedOn: date("issued_on"),
    expiresOn: date("expires_on"),
    renewalLeadDays: integer("renewal_lead_days").notNull().default(60),
    responsibleUserId: uuid("responsible_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    documentUrl: text("document_url"),
    notes: text("notes"),
    /** active | renewing | renewed | archived */
    status: text("status").notNull().default("active"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("compliance_items_org_expiry_idx").on(t.organizationId, t.expiresOn),
    index("compliance_items_villa_idx").on(t.villaId),
  ],
);

export const complianceAlertLog = pgTable(
  "compliance_alert_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    sourceKey: text("source_key").notNull(),
    thresholdDays: integer("threshold_days").notNull(),
    expiresOn: date("expires_on").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("compliance_alert_log_uniq").on(t.organizationId, t.sourceKey, t.thresholdDays, t.expiresOn)],
);

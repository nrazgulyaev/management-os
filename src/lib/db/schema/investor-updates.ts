import { pgTable, uuid, text, integer, date, jsonb, timestamp, index, unique } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { projects } from "./projects";
import { appUsers } from "./identity";
import { investors } from "./investor-capital";

/** Dev OS quarterly investor updates + delivery tracking (migration 0211). */
export const investorUpdates = pgTable(
  "investor_updates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    periodYear: integer("period_year").notNull(),
    periodQuarter: integer("period_quarter").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    /** draft | edited | approved | sent */
    status: text("status").notNull().default("draft"),
    facts: jsonb("facts").notNull(),
    factsGeneratedAt: timestamp("facts_generated_at", { withTimezone: true }).notNull().defaultNow(),
    bodies: jsonb("bodies").notNull(),
    /** template | ai_polish */
    draftMode: text("draft_mode").notNull().default("template"),
    aiNote: text("ai_note"),
    approvedBy: uuid("approved_by").references(() => appUsers.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    sentBy: uuid("sent_by").references(() => appUsers.id, { onDelete: "set null" }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentSnapshot: jsonb("sent_snapshot"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("investor_updates_period_uq").on(t.organizationId, t.projectId, t.periodYear, t.periodQuarter),
    index("investor_updates_org_idx").on(t.organizationId, t.periodYear, t.periodQuarter),
    index("investor_updates_project_idx").on(t.projectId),
  ],
);

export const investorUpdateDeliveries = pgTable(
  "investor_update_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    updateId: uuid("update_id")
      .notNull()
      .references(() => investorUpdates.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    investorId: uuid("investor_id")
      .notNull()
      .references(() => investors.id, { onDelete: "cascade" }),
    language: text("language").notNull().default("en"),
    emailTo: text("email_to"),
    /** sent | dry_run | failed | skipped_no_email */
    emailStatus: text("email_status").notNull().default("skipped_no_email"),
    emailDetail: text("email_detail"),
    notifiedAt: timestamp("notified_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [
    unique("investor_update_deliveries_uq").on(t.updateId, t.investorId),
    index("investor_update_deliveries_investor_idx").on(t.investorId, t.notifiedAt),
  ],
);

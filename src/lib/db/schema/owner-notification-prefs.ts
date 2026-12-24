/**
 * Phase 2 data-wiring PR 3 (Owner slice) — owner_notification_prefs.
 *
 * One row per owner. Drives the Owner Portal settings page toggles.
 * Defaults match the audit (arrivalAlerts + marketingUpdates opt-in;
 * everything else opt-out).
 *
 * Per docs/audits/2026-05-27-phase-2-data-wiring-scope.md § Owner Portal.
 */

import { boolean, date, index, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { owners } from "./ownership";
import { organizations } from "./saas";

export const ownerNotificationPrefs = pgTable(
  "owner_notification_prefs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id, { onDelete: "cascade" }),
    /** TENANCY (migration 0152 add, 0158 NOT NULL): org anchor, backfilled
     *  via owner → ownership_shares → project.organization_id. Threaded into
     *  the prefs upsert insert path (thread-portal unit). */
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, {
        onDelete: "restrict",
      }),
    statementReady: boolean("statement_ready").notNull().default(true),
    maintenanceUpdates: boolean("maintenance_updates").notNull().default(true),
    qReviewReminder: boolean("q_review_reminder").notNull().default(true),
    /** Opt-in per audit — defaults false. */
    arrivalAlerts: boolean("arrival_alerts").notNull().default(false),
    /** Opt-in per audit — defaults false. */
    marketingUpdates: boolean("marketing_updates").notNull().default(false),
    taxDocReady: boolean("tax_doc_ready").notNull().default(true),
    /** The weekly summary, for companies that send one (0253). */
    weeklySummary: boolean("weekly_summary").notNull().default(true),
    /** The language messages to the owner are written in. Null = English. */
    language: text("language"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("owner_notification_prefs_owner_uniq").on(t.ownerId),
    index("owner_notification_prefs_organization_idx").on(t.organizationId),
  ],
);

type SendStatus = "pending" | "sent" | "failed" | "off";

export const ownerWeeklySummaries = pgTable(
  "owner_weekly_summaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id, { onDelete: "cascade" }),
    /** Monday of the week it tells about. */
    weekStart: date("week_start").notNull(),
    language: text("language").notNull(),
    content: jsonb("content").notNull(),
    emailStatus: text("email_status").$type<SendStatus>().notNull().default("pending"),
    whatsappStatus: text("whatsapp_status").$type<SendStatus>().notNull().default("pending"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [unique("owner_weekly_summaries_owner_id_week_start_key").on(t.ownerId, t.weekStart)],
);

export type OwnerNotificationPrefs = typeof ownerNotificationPrefs.$inferSelect;
export type NewOwnerNotificationPrefs = typeof ownerNotificationPrefs.$inferInsert;

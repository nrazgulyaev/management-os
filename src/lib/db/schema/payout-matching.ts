/** Reconciliation of platform payouts (migration 0256). Not the owner payouts of finance.ts. */
import { bigint, boolean, date, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

const money = (name: string) => bigint(name, { mode: "bigint" });
const at = (name: string) => timestamp(name, { withTimezone: true });

export const payoutMatchingSettings = pgTable("payout_matching_settings", {
  organizationId: uuid("organization_id").primaryKey(),
  tolerance: jsonb("tolerance").$type<Record<string, string>>().notNull().default({}),
  lateAfterDays: integer("late_after_days").notNull().default(14),
  updatedBy: uuid("updated_by"),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const payoutColumnMaps = pgTable(
  "payout_column_maps",
  {
    organizationId: uuid("organization_id").notNull(),
    platform: text("platform").notNull(),
    mapping: jsonb("mapping").notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.platform] })],
);

export const payoutReports = pgTable("payout_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  platform: text("platform").notNull(),
  fileName: text("file_name").notNull(),
  contentHash: text("content_hash").notNull(),
  linesAdded: integer("lines_added").notNull().default(0),
  linesRepeated: integer("lines_repeated").notNull().default(0),
  rowsSkipped: integer("rows_skipped").notNull().default(0),
  uploadedBy: uuid("uploaded_by"),
  uploadedAt: at("uploaded_at").notNull().defaultNow(),
});

export const platformPayouts = pgTable("platform_payouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  platform: text("platform").notNull(),
  payoutKey: text("payout_key").notNull(),
  currency: text("currency").notNull(),
  reference: text("reference"),
  paidOn: date("paid_on"),
  status: text("status").$type<"open" | "closed">().notNull().default("open"),
  closedBy: uuid("closed_by"),
  closedAt: at("closed_at"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const platformPayoutLines = pgTable("platform_payout_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull(),
  payoutId: uuid("payout_id").notNull(),
  reportId: uuid("report_id").notNull(),
  platform: text("platform").notNull(),
  lineKey: text("line_key").notNull(),
  rowNo: integer("row_no").notNull(),
  code: text("code").notNull().default(""),
  kindLabel: text("kind_label"),
  listing: text("listing"),
  checkIn: date("check_in"),
  checkOut: date("check_out"),
  amountMinor: money("amount_minor").notNull(),
  grossMinor: money("gross_minor"),
  commissionMinor: money("commission_minor"),
  taxMinor: money("tax_minor"),
  currency: text("currency").notNull(),
  bookingId: uuid("booking_id"),
  linkedByPerson: boolean("linked_by_person").notNull().default(false),
  suggestedBookingId: uuid("suggested_booking_id"),
  status: text("status").$type<"matched" | "difference" | "unmatched">().notNull().default("unmatched"),
  reasons: text("reasons").array().notNull().default([]),
  expectedMinor: money("expected_minor"),
  differenceMinor: money("difference_minor"),
  state: text("state").$type<"ok" | "open" | "accepted" | "ignored">().notNull().default("open"),
  note: text("note"),
  decidedBy: uuid("decided_by"),
  decidedAt: at("decided_at"),
  raw: jsonb("raw"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const payoutExpectedWaivers = pgTable("payout_expected_waivers", {
  bookingId: uuid("booking_id").primaryKey(),
  organizationId: uuid("organization_id").notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by"),
  createdAt: at("created_at").notNull().defaultNow(),
});

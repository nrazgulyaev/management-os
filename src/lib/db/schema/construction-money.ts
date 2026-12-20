import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  numeric,
  date,
  jsonb,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { projects } from "./projects";
import { organizations } from "./saas";
import { devCommitmentsLedger, devCostCategories } from "./dev-finance";

/**
 * Subcontractor progress claim against a dev_commitments_ledger row
 * (migration 0219). Amounts are minor units of the commitment currency.
 * draft -> submitted -> approved (creates a payable dev_invoice) | rejected | void.
 * "Paid" is derived from the invoice, never stored.
 */
export const devSubcontractClaims = pgTable(
  "dev_subcontract_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id),
    commitmentId: uuid("commitment_id")
      .notNull()
      .references(() => devCommitmentsLedger.id),
    claimNumber: integer("claim_number").notNull(),
    vendorId: uuid("vendor_id"),
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    description: text("description"),
    currency: text("currency").notNull(),
    claimAmountMinor: bigint("claim_amount_minor", { mode: "bigint" }).notNull(),
    cumulativeClaimedMinor: bigint("cumulative_claimed_minor", { mode: "bigint" }).notNull(),
    contractValueMinor: bigint("contract_value_minor", { mode: "bigint" }).notNull(),
    percentCompleteBps: integer("percent_complete_bps").notNull().default(0),
    retentionPercent: numeric("retention_percent", { precision: 5, scale: 2 })
      .notNull()
      .default("0"),
    retentionMinor: bigint("retention_minor", { mode: "bigint" }).notNull().default(0n),
    netPayableMinor: bigint("net_payable_minor", { mode: "bigint" }).notNull(),
    claimAmountUsdMinor: bigint("claim_amount_usd_minor", { mode: "bigint" }).notNull(),
    fxRateAtCommit: numeric("fx_rate_at_commit", { precision: 20, scale: 8 }).notNull(),
    /** 'draft' | 'submitted' | 'approved' | 'rejected' | 'void' */
    status: text("status").notNull().default("draft"),
    invoiceId: uuid("invoice_id"),
    rejectionReason: text("rejection_reason"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dev_subcontract_claims_org_project_idx").on(t.organizationId, t.projectId),
  ],
);
export type DevSubcontractClaim = typeof devSubcontractClaims.$inferSelect;

export const devRetentionReleases = pgTable(
  "dev_retention_releases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    commitmentId: uuid("commitment_id")
      .notNull()
      .references(() => devCommitmentsLedger.id),
    /** 'practical_completion' | 'end_of_defects' | 'partial' | 'other' */
    releaseType: text("release_type").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    note: text("note").notNull(),
    /** [{invoiceId, claimId, amountMinor}] */
    allocations: jsonb("allocations").notNull().default([]),
    releasedBy: uuid("released_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("dev_retention_releases_commitment_idx").on(t.organizationId, t.commitmentId)],
);
export type DevRetentionRelease = typeof devRetentionReleases.$inferSelect;

export const devCostForecastOverrides = pgTable("dev_cost_forecast_overrides", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id),
  categoryId: uuid("category_id")
    .notNull()
    .references(() => devCostCategories.id),
  costToCompleteUsdMinor: bigint("cost_to_complete_usd_minor", { mode: "bigint" }).notNull(),
  note: text("note").notNull(),
  setBy: uuid("set_by").references(() => appUsers.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type DevCostForecastOverride = typeof devCostForecastOverrides.$inferSelect;

import {
  pgTable,
  uuid,
  text,
  timestamp,
  bigint,
  numeric,
  date,
  boolean,
  integer,
  jsonb,
  index,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { projects, villas } from "./projects";
import { owners, ownershipShares } from "./ownership";
import { bookings } from "./bookings";
import { documents } from "./documents";
import { payoutMethods } from "./ownership";
import { organizations } from "./saas";
import { ownerThreads } from "./owner-threads";

/**
 * Finance domain — investor-grade ledger.
 *
 * Money rule (binding): every monetary column is BIGINT minor units of `currency`.
 * USD 123.45 → 12345. IDR 100,000 → 10000000 (IDR has 2 decimal scale conventionally).
 * Floating point is forbidden for amounts at rest. Display-time conversion is
 * the renderer's job, not the storage's.
 *
 * Period locking is enforced via `fn_prevent_locked_period_mutation()` in the
 * migration. Application code must still call `assertPeriodOpen()` so the UI
 * can refuse before round-tripping to the DB, but the DB is the hard line.
 */

export const fxRates = pgTable(
  "fx_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    baseCurrency: text("base_currency").notNull(),
    quoteCurrency: text("quote_currency").notNull(),
    rate: numeric("rate", { precision: 18, scale: 9 }).notNull(),
    rateDate: date("rate_date").notNull(),
    source: text("source"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("fx_rates_unique").on(t.baseCurrency, t.quoteCurrency, t.rateDate),
    index("fx_rates_date_idx").on(t.rateDate),
  ],
);

export const revenueLines = pgTable(
  "revenue_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "set null" }),
    revenueType: text("revenue_type").notNull(),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    serviceDate: date("service_date"),
    earnedAt: timestamp("earned_at", { withTimezone: true }),
    source: text("source").notNull().default("manual"),
    sourceReference: text("source_reference"),
    visibility: text("visibility").notNull().default("internal"),
    status: text("status").notNull().default("posted"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("revenue_lines_villa_date_idx").on(t.villaId, t.serviceDate),
    index("revenue_lines_project_date_idx").on(t.projectId, t.serviceDate),
    index("revenue_lines_booking_idx").on(t.bookingId),
    index("revenue_lines_status_idx").on(t.status),
    // PERF (0181): the statement generator pulls posted rows by scope within a
    // period window; lead with status='posted' (pinned every pull) so the
    // (status, villa_id, service_date) index is fully usable.
    index("revenue_lines_status_villa_date_idx").on(
      t.status,
      t.villaId,
      t.serviceDate,
    ),
  ],
);

export const feeLines = pgTable(
  "fee_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    feeType: text("fee_type").notNull(),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    feeDate: date("fee_date"),
    source: text("source").notNull().default("manual"),
    sourceReference: text("source_reference"),
    status: text("status").notNull().default("posted"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("fee_lines_villa_date_idx").on(t.villaId, t.feeDate),
    index("fee_lines_project_date_idx").on(t.projectId, t.feeDate),
    index("fee_lines_booking_idx").on(t.bookingId),
    // PERF (0181): statement-generator posted-row pull by scope + period.
    index("fee_lines_status_villa_date_idx").on(
      t.status,
      t.villaId,
      t.feeDate,
    ),
  ],
);

export const expenseLines = pgTable(
  "expense_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    expenseType: text("expense_type").notNull(),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    expenseDate: date("expense_date").notNull(),
    allocationScope: text("allocation_scope").notNull().default("villa"),
    /**
     * STAFF-COST-MODEL (migration 0171) — who actually pays, DECOUPLED from
     * allocation_scope (which stays the geographic target). owner | management
     * | shared_pool. This is the contract column phase 2 (statement generator +
     * company-P&L report) reads to route the money:
     *   owner / shared_pool → owner-chargeable (reaches the owner statement;
     *     shared_pool apportions across the complex's owners per villa)
     *   management → company P&L only, never reduces owner payout
     * A management-borne cost can still carry a villa_id/project_id target.
     * Manual expenses default to 'owner'. CHECK enforced at DB level.
     */
    costBearer: text("cost_bearer").notNull().default("owner"),
    capitalized: boolean("capitalized").notNull().default(false),
    ownerChargeable: boolean("owner_chargeable").notNull().default(true),
    requiresOwnerApproval: boolean("requires_owner_approval").notNull().default(false),
    approvalStatus: text("approval_status").notNull().default("not_required"),
    receiptDocumentId: uuid("receipt_document_id").references(() => documents.id, { onDelete: "set null" }),
    status: text("status").notNull().default("posted"),
    // PAYROLL-1 (migration 0170): when an expense line is generated by a
    // monthly payroll run it points back to the run + staff member. Both
    // nullable — manual expenses (the common case) leave them NULL. FK target
    // tables live in schema/payroll.ts; we keep these as bare uuid columns here
    // to avoid an import cycle (finance ⇄ payroll) — the DB-level FK exists.
    payrollRunId: uuid("payroll_run_id"),
    staffId: uuid("staff_id"),
    // Migration 0262: the Google Sheet a line was read from (schema/owner-taxes.ts) and
    // the key that keeps the same sheet row from being entered twice.
    expenseSheetId: uuid("expense_sheet_id"),
    importKey: text("import_key"),
    // Migration 0290: a cost shared by the villas of a rental pool (schema/villa-pools.ts).
    // Set exactly when allocation_scope is rental_pool; such a line has no villa_id.
    villaPoolId: uuid("villa_pool_id"),
    // Migration 0295: the purchase this cost comes from. The FK lives in SQL.
    purchaseOrderId: uuid("purchase_order_id"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("expense_lines_villa_date_idx").on(t.villaId, t.expenseDate),
    index("expense_lines_project_date_idx").on(t.projectId, t.expenseDate),
    index("expense_lines_scope_idx").on(t.allocationScope),
    index("expense_lines_cost_bearer_idx").on(t.costBearer),
    index("expense_lines_payroll_run_idx").on(t.payrollRunId),
    // PERF (0181): statement-generator posted-row pull by scope + period.
    index("expense_lines_status_villa_date_idx").on(
      t.status,
      t.villaId,
      t.expenseDate,
    ),
  ],
);

export const allocationRules = pgTable(
  "allocation_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "cascade" }),
    ruleName: text("rule_name").notNull(),
    allocationModel: text("allocation_model").notNull(),
    appliesTo: text("applies_to").notNull(),
    basis: text("basis").notNull(),
    config: jsonb("config"),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on"),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("allocation_rules_project_idx").on(t.projectId)],
);

export const expenseAllocations = pgTable(
  "expense_allocations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expenseLineId: uuid("expense_line_id")
      .notNull()
      .references(() => expenseLines.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "set null" }),
    ownershipShareId: uuid("ownership_share_id").references(() => ownershipShares.id, {
      onDelete: "set null",
    }),
    allocationRuleId: uuid("allocation_rule_id").references(() => allocationRules.id, {
      onDelete: "set null",
    }),
    allocatedAmountMinor: bigint("allocated_amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    allocationBasis: text("allocation_basis").notNull(),
    allocationPercent: numeric("allocation_percent", { precision: 9, scale: 6 }),
    /** Materialised owner_statements row this allocation belongs to. */
    statementId: uuid("statement_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("expense_allocations_expense_idx").on(t.expenseLineId),
    index("expense_allocations_owner_idx").on(t.ownerId),
    index("expense_allocations_statement_idx").on(t.statementId),
  ],
);

export const taxLines = pgTable(
  "tax_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    taxType: text("tax_type").notNull(),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    taxDate: date("tax_date").notNull(),
    status: text("status").notNull().default("posted"),
    ownerVisible: boolean("owner_visible").notNull().default(true),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tax_lines_villa_date_idx").on(t.villaId, t.taxDate),
    index("tax_lines_project_date_idx").on(t.projectId, t.taxDate),
  ],
);

export const reserveMovements = pgTable(
  "reserve_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "set null" }),
    reserveType: text("reserve_type").notNull(),
    movementType: text("movement_type").notNull(),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    movementDate: date("movement_date").notNull(),
    sourceType: text("source_type"),
    sourceId: uuid("source_id"),
    status: text("status").notNull().default("posted"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reserve_movements_villa_idx").on(t.villaId, t.movementDate),
    index("reserve_movements_project_idx").on(t.projectId, t.movementDate),
    index("reserve_movements_type_idx").on(t.reserveType),
  ],
);

export const managementFeeRules = pgTable(
  "management_fee_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "cascade" }),
    ruleName: text("rule_name").notNull(),
    feeModel: text("fee_model").notNull(),
    feePercent: numeric("fee_percent", { precision: 6, scale: 3 }),
    fixedAmountMinor: bigint("fixed_amount_minor", { mode: "bigint" }),
    currency: text("currency"),
    config: jsonb("config"),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on"),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("management_fee_rules_org_idx").on(t.organizationId),
    index("management_fee_rules_project_idx").on(t.projectId),
    index("management_fee_rules_villa_idx").on(t.villaId),
  ],
);

/**
 * STATEMENT-SETTINGS (migrations 0182, 0183) — configuration for the canonical
 * owner-statement generator. PER-SCOPE rows keyed by (organization_id,
 * project_id, owner_id): the most-specific row wins (owner > project > org).
 * A row with project_id + owner_id both NULL is the ORG-DEFAULT (what every
 * 0182 row became). The unique index COALESCEs the nullable scope cols to a
 * sentinel uuid so exactly one row exists per scope tuple. The app reads it via
 * getStatementSettings() (org-scoped) and falls back to
 * STATEMENT_SETTINGS_DEFAULTS when no row exists — so an org without a row keeps
 * TODAY's generation behavior exactly.
 */
export const orgStatementSettings = pgTable(
  "org_statement_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    // SCOPE (0183): NULL/NULL = org-default; project set = whole project;
    // owner set = single owner. Most-specific wins at read time.
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "cascade" }),
    includeFees: boolean("include_fees").notNull().default(true),
    includeExpenses: boolean("include_expenses").notNull().default(true),
    includeManagementFee: boolean("include_management_fee").notNull().default(true),
    /** 'off' | 'ledger' | 'formula' */
    taxMode: text("tax_mode").notNull().default("formula"),
    taxPct: numeric("tax_pct", { precision: 6, scale: 3 }).notNull().default("11.000"),
    taxLabel: text("tax_label").notNull().default("Tax"),
    /** 'off' | 'ledger' | 'formula' */
    reserveMode: text("reserve_mode").notNull().default("formula"),
    reservePct: numeric("reserve_pct", { precision: 6, scale: 3 }).notNull().default("3.000"),
    reserveLabel: text("reserve_label").notNull().default("Reserve"),
    // MGMT (0183): 'off' | 'ledger' | 'formula'. 'formula' uses mgmtPct (% of
    // gross); 'ledger' reads posted management-fee lines (today's behavior).
    mgmtMode: text("mgmt_mode").notNull().default("formula"),
    mgmtPct: numeric("mgmt_pct", { precision: 6, scale: 3 }).notNull().default("20.000"),
    mgmtLabel: text("mgmt_label").notNull().default("Management fee"),
    /** 0290: gross = all income; net = see feeBaseMinor in villa-pools/pure.ts. */
    mgmtBase: text("mgmt_base").$type<"gross" | "net">().notNull().default("gross"),
    /** 'ledger' | 'bookings' — where gross revenue comes from (0183). */
    revenueSource: text("revenue_source").notNull().default("bookings"),
    statementCurrency: text("statement_currency").notNull().default("IDR"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by"),
  },
  (t) => [
    // 0183: one row per (org, project, owner) scope. COALESCE-on-NULL handled
    // at the DB level (see migration); Drizzle tracks the column set here.
    uniqueIndex("org_statement_settings_scope_unique").on(
      t.organizationId,
      t.projectId,
      t.ownerId,
    ),
  ],
);

/**
 * STATEMENT CUSTOM DEDUCTIONS (migration 0183) — operator-defined extra
 * deduction lines on the owner statement (e.g. "Linen fee", "Pool service"),
 * scoped the same (org / project / owner) way as orgStatementSettings.
 *   - mode='formula' → pct is a % of gross revenue.
 *   - mode='fixed'   → fixedAmountMinor is a flat minor-unit amount.
 * Inactive rows (active=false) are kept for history but skipped by the
 * generator. Each row is a DEDUCTION (subtracts from net), per the #283 sign
 * convention.
 */
export const orgStatementCustomDeductions = pgTable(
  "org_statement_custom_deductions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    /** 'formula' | 'fixed' */
    mode: text("mode").notNull().default("formula"),
    /** % of gross revenue when mode='formula'. */
    pct: numeric("pct", { precision: 6, scale: 3 }),
    /** Flat minor-unit amount when mode='fixed'. */
    fixedAmountMinor: bigint("fixed_amount_minor", { mode: "bigint" }),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("org_statement_custom_deductions_org_idx").on(t.organizationId),
  ],
);

export const managementFeeLines = pgTable(
  "management_fee_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "set null" }),
    statementId: uuid("statement_id"),
    ruleId: uuid("rule_id").references(() => managementFeeRules.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    feeDate: date("fee_date").notNull(),
    status: text("status").notNull().default("posted"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("management_fee_lines_villa_idx").on(t.villaId, t.feeDate),
    index("management_fee_lines_owner_idx").on(t.ownerId),
  ],
);

export const statementPeriods = pgTable(
  "statement_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    label: text("label").notNull(),
    status: text("status").notNull().default("open"),
    closedBy: uuid("closed_by").references(() => appUsers.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("statement_periods_org_range_unique").on(t.organizationId, t.periodStart, t.periodEnd),
    index("statement_periods_status_idx").on(t.status),
  ],
);

export const ownerStatements = pgTable(
  "owner_statements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id, { onDelete: "restrict" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => statementPeriods.id, { onDelete: "restrict" }),
    statementCode: text("statement_code").notNull().unique(),
    managementModel: text("management_model").notNull(),
    currency: text("currency").notNull(),
    grossRevenueMinor: bigint("gross_revenue_minor", { mode: "bigint" }).notNull().default(0n),
    totalFeesMinor: bigint("total_fees_minor", { mode: "bigint" }).notNull().default(0n),
    totalExpensesMinor: bigint("total_expenses_minor", { mode: "bigint" }).notNull().default(0n),
    totalTaxesMinor: bigint("total_taxes_minor", { mode: "bigint" }).notNull().default(0n),
    totalReservesMinor: bigint("total_reserves_minor", { mode: "bigint" }).notNull().default(0n),
    managementFeeMinor: bigint("management_fee_minor", { mode: "bigint" }).notNull().default(0n),
    netPayoutMinor: bigint("net_payout_minor", { mode: "bigint" }).notNull().default(0n),
    occupancyRate: numeric("occupancy_rate", { precision: 6, scale: 3 }),
    adrMinor: bigint("adr_minor", { mode: "bigint" }),
    revparMinor: bigint("revpar_minor", { mode: "bigint" }),
    annualizedYield: numeric("annualized_yield", { precision: 8, scale: 4 }),
    status: text("status").notNull().default("draft"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    // STATEMENT-1: added by migration 0104. Org tenancy + period
    // anchor + integrity hash + delivery telemetry.
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    periodMonth: date("period_month"),
    operatorCommissionPct: numeric("operator_commission_pct", {
      precision: 6,
      scale: 4,
    }),
    fxRateSnapshot: numeric("fx_rate_snapshot", { precision: 15, scale: 4 }),
    netToOwnerUsdMinor: bigint("net_to_owner_usd_minor", { mode: "bigint" }),
    contentHash: text("content_hash"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentToEmail: text("sent_to_email"),
    pdfUrl: text("pdf_url"),
    disputeNotes: text("dispute_notes"),
    // Phase 2 data-wiring PR 1 — owner-side state machine, independent
    // of mgmt-side `status`. The auto-ack scheduler reads
    // (owner_state, auto_ack_at) to flip pending → auto_acknowledged
    // after the TTL.
    /** Enum: pending | viewed | acknowledged | disputed | auto_acknowledged | superseded. */
    ownerState: text("owner_state").notNull().default("pending"),
    ownerViewedAt: timestamp("owner_viewed_at", { withTimezone: true }),
    ownerAckedAt: timestamp("owner_acked_at", { withTimezone: true }),
    ownerDisputedAt: timestamp("owner_disputed_at", { withTimezone: true }),
    /** Populated when statement becomes "ready for owner" so the auto-ack scheduler knows when to fire. */
    autoAckAt: timestamp("auto_ack_at", { withTimezone: true }),
    /** Enum (set by raiseStatementDisputeAction): line_amount | line_missing | fees_too_high | other. */
    disputeReasonKind: text("dispute_reason_kind"),
    // Phase 2 PR 3 — FK to ownerThreads.id wired now that the
    // table exists. Migration 0114 adds the constraint at the DB level.
    disputeThreadId: uuid("dispute_thread_id").references(() => ownerThreads.id, {
      onDelete: "set null",
    }),
    /**
     * FC-OWNER-STATEMENTS §4.4 — resolve→reissue link. The OLD row points
     * forward to the revised statement that replaced it; set together with
     * owner_state='superseded'. Migration 0117. Self-FK needs the AnyPgColumn
     * return annotation to break Drizzle's circular type inference.
     */
    supersededById: uuid("superseded_by_id").references(
      (): AnyPgColumn => ownerStatements.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("owner_statements_owner_period_idx").on(t.ownerId, t.periodId),
    index("owner_statements_period_idx").on(t.periodId),
    index("owner_statements_status_idx").on(t.status),
    index("owner_statements_org_idx").on(t.organizationId),
    // PERF: the statements list/dashboard filters org + status and org +
    // period_month together.
    index("owner_statements_org_status_idx").on(t.organizationId, t.status),
    index("owner_statements_org_period_month_idx").on(
      t.organizationId,
      t.periodMonth,
    ),
    index("owner_statements_period_month_idx").on(t.periodMonth),
    index("owner_statements_owner_state_auto_ack_idx").on(t.ownerState, t.autoAckAt),
    index("owner_statements_superseded_by_idx").on(t.supersededById),
    // PERF (0181): generator idempotency lookup pins
    // (organization_id, owner_id, period_id) — the existing
    // (owner_id, period_id) lacks org. The live list orders
    // (organization_id, period_month DESC, created_at DESC) — the existing
    // (org, period_month) lacks the created_at sort tiebreak.
    index("owner_statements_org_owner_period_idx").on(
      t.organizationId,
      t.ownerId,
      t.periodId,
    ),
    index("owner_statements_org_period_month_created_idx").on(
      t.organizationId,
      t.periodMonth,
      t.createdAt,
    ),
  ],
);

export const statementLines = pgTable(
  "statement_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    statementId: uuid("statement_id")
      .notNull()
      .references(() => ownerStatements.id, { onDelete: "cascade" }),
    lineType: text("line_type").notNull(),
    sourceTable: text("source_table"),
    sourceId: uuid("source_id"),
    category: text("category").notNull(),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    ownerVisible: boolean("owner_visible").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("statement_lines_statement_idx").on(t.statementId, t.sortOrder),
    index("statement_lines_type_idx").on(t.lineType),
  ],
);

export const financeAdjustments = pgTable(
  "finance_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "set null" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    statementId: uuid("statement_id").references(() => ownerStatements.id, {
      onDelete: "set null",
    }),
    adjustmentType: text("adjustment_type").notNull(),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    adjustmentDate: date("adjustment_date").notNull(),
    status: text("status").notNull().default("posted"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("finance_adjustments_statement_idx").on(t.statementId)],
);

export const payoutBatches = pgTable(
  "payout_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchCode: text("batch_code").notNull().unique(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("draft"),
    approvedBy: uuid("approved_by").references(() => appUsers.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    // WRITE-FLOW-AUDIT (migration 0160): tenancy scope for payout writes.
    // Backfilled to the linked statement's org or ARCONIQUE_DEFAULT; every
    // insert site stamps it from requireOrgId(). NOT NULL enforced by the
    // guarded migration 0163.
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, {
        onDelete: "restrict",
      }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("payout_batches_status_idx").on(t.status),
    index("payout_batches_org_idx").on(t.organizationId),
  ],
);

export const payoutLines = pgTable(
  "payout_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    payoutBatchId: uuid("payout_batch_id").references(() => payoutBatches.id, {
      onDelete: "set null",
    }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id, { onDelete: "restrict" }),
    payoutMethodId: uuid("payout_method_id").references(() => payoutMethods.id, {
      onDelete: "set null",
    }),
    statementId: uuid("statement_id").references(() => ownerStatements.id, {
      onDelete: "set null",
    }),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull().default("pending"),
    reference: text("reference"),
    scheduledFor: date("scheduled_for"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** Migration 0263. false = created before owner balances existed; it never touches a balance. */
    onBalance: boolean("on_balance").notNull().default(false),
    /** Set when the owner asked for the money in the cabinet. */
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    ownerNote: text("owner_note"),
    declineReason: text("decline_reason"),
    // WRITE-FLOW-AUDIT (migration 0160): tenancy scope for payout-line
    // reads/writes. Backfilled via owner_statements.organization_id (or the
    // batch / ARCONIQUE_DEFAULT); createPayoutLineAction stamps it from
    // requireOrgId(). NOT NULL enforced by the guarded migration 0163.
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, {
        onDelete: "restrict",
      }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("payout_lines_owner_idx").on(t.ownerId),
    index("payout_lines_batch_idx").on(t.payoutBatchId),
    index("payout_lines_status_idx").on(t.status),
    index("payout_lines_org_idx").on(t.organizationId),
  ],
);

/** The owner's balance, line by line (migration 0263). Rows are only ever added. */
export const ownerBalanceEntries = pgTable(
  "owner_balance_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id, { onDelete: "restrict" }),
    /** statement | payout | top_up | opening | correction */
    kind: text("kind").notNull(),
    /** Signed: plus is the owner's money, minus is taken off. */
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    statementId: uuid("statement_id").references(() => ownerStatements.id, { onDelete: "restrict" }),
    payoutLineId: uuid("payout_line_id").references(() => payoutLines.id, { onDelete: "restrict" }),
    note: text("note"),
    entryDate: date("entry_date").notNull(),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("owner_balance_entries_owner_idx").on(t.organizationId, t.ownerId, t.currency),
    index("owner_balance_entries_statement_idx").on(t.statementId),
    uniqueIndex("owner_balance_entries_payout_uidx").on(t.payoutLineId),
  ],
);

// Convenience types
export type FxRate = typeof fxRates.$inferSelect;
export type RevenueLine = typeof revenueLines.$inferSelect;
export type NewRevenueLine = typeof revenueLines.$inferInsert;
export type FeeLine = typeof feeLines.$inferSelect;
export type NewFeeLine = typeof feeLines.$inferInsert;
export type ExpenseLine = typeof expenseLines.$inferSelect;
export type NewExpenseLine = typeof expenseLines.$inferInsert;
export type AllocationRule = typeof allocationRules.$inferSelect;
export type ExpenseAllocation = typeof expenseAllocations.$inferSelect;
export type TaxLine = typeof taxLines.$inferSelect;
export type NewTaxLine = typeof taxLines.$inferInsert;
export type ReserveMovement = typeof reserveMovements.$inferSelect;
export type NewReserveMovement = typeof reserveMovements.$inferInsert;
export type ManagementFeeRule = typeof managementFeeRules.$inferSelect;
export type ManagementFeeLine = typeof managementFeeLines.$inferSelect;
export type OrgStatementSettings = typeof orgStatementSettings.$inferSelect;
export type NewOrgStatementSettings = typeof orgStatementSettings.$inferInsert;
export type OrgStatementCustomDeduction = typeof orgStatementCustomDeductions.$inferSelect;
export type NewOrgStatementCustomDeduction = typeof orgStatementCustomDeductions.$inferInsert;
export type StatementPeriod = typeof statementPeriods.$inferSelect;
export type OwnerStatement = typeof ownerStatements.$inferSelect;
export type NewOwnerStatement = typeof ownerStatements.$inferInsert;
export type StatementLine = typeof statementLines.$inferSelect;
export type NewStatementLine = typeof statementLines.$inferInsert;
export type FinanceAdjustment = typeof financeAdjustments.$inferSelect;
export type PayoutBatch = typeof payoutBatches.$inferSelect;
export type PayoutLine = typeof payoutLines.$inferSelect;

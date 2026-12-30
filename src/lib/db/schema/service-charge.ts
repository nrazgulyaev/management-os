/** The service charge of a complex and the monthly bills of its villas (migration 0285). */
import { bigint, boolean, date, index, integer, numeric, pgTable, primaryKey, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import type { ItemCharge, ItemSource, Serves, Split, Utility } from "@/features/service-charge/kinds";
import { expenseLines } from "./finance";
import { appUsers } from "./identity";
import { staff } from "./payroll";
import { projects, villas } from "./projects";
import { organizations } from "./saas";

const org = () => uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" });
const by = (column: string) => uuid(column).references(() => appUsers.id, { onDelete: "set null" });
const at = (column: string) => timestamp(column, { withTimezone: true });
const money = (column: string) => bigint(column, { mode: "bigint" });

export const serviceChargeSettings = pgTable(
  "service_charge_settings",
  {
    projectId: uuid("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
    organizationId: org(),
    currency: text("currency").notNull().default("IDR"),
    cleaningsPerWeek: numeric("cleanings_per_week", { precision: 4, scale: 2 }).notNull().default("2"),
    extraCleaningMinor: money("extra_cleaning_minor"),
    laundryBy: text("laundry_by").$type<"own" | "supplier">().notNull().default("supplier"),
    laundryName: text("laundry_name"),
    laundryKgMinor: money("laundry_kg_minor"),
    updatedBy: by("updated_by"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("service_charge_settings_org_idx").on(t.organizationId)],
);

/** A villa without a row pays for every month. */
export const serviceChargeVillas = pgTable("service_charge_villas", {
  villaId: uuid("villa_id").primaryKey().references(() => villas.id, { onDelete: "cascade" }),
  organizationId: org(),
  fromDate: date("from_date"),
  toDate: date("to_date"),
});

export const serviceChargeItems = pgTable(
  "service_charge_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    source: text("source").$type<ItemSource>().notNull(),
    staffId: uuid("staff_id").references(() => staff.id, { onDelete: "restrict" }),
    expenseTypes: text("expense_types").array().notNull().default([]),
    meterUtility: text("meter_utility").$type<Utility>(),
    meterServes: text("meter_serves").$type<Serves>(),
    amountMinor: money("amount_minor"),
    split: text("split").$type<Split>().notNull().default("area"),
    sharePercent: numeric("share_percent", { precision: 6, scale: 3 }).notNull().default("100"),
    everyMonths: smallint("every_months").notNull().default(1),
    firstMonth: date("first_month"),
    charge: text("charge").$type<ItemCharge>().notNull().default("included"),
    extraVillaIds: uuid("extra_villa_ids").array().notNull().default([]),
    sort: integer("sort").notNull().default(0),
    archivedAt: at("archived_at"),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("service_charge_items_project_idx").on(t.organizationId, t.projectId)],
);

export const serviceChargePrices = pgTable(
  "service_charge_prices",
  {
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    organizationId: org(),
    utility: text("utility").$type<Utility>().notNull(),
    fromMonth: date("from_month").notNull(),
    priceMinor: money("price_minor").notNull(),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.utility, t.fromMonth] })],
);

export const villaLaundry = pgTable(
  "villa_laundry",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    washedOn: date("washed_on").notNull(),
    kg: numeric("kg", { precision: 7, scale: 2 }).notNull(),
    inBase: boolean("in_base").notNull().default(true),
    priceMinor: money("price_minor").notNull(),
    amountMinor: money("amount_minor").notNull(),
    currency: text("currency").notNull(),
    receipt: text("receipt"),
    voidedAt: at("voided_at"),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("villa_laundry_villa_idx").on(t.villaId, t.washedOn), index("villa_laundry_org_idx").on(t.organizationId, t.washedOn)],
);

export const serviceChargeCorrections = pgTable(
  "service_charge_corrections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    month: date("month").notNull(),
    name: text("name").notNull(),
    /** Plus = the owner pays more, minus = less. */
    amountMinor: money("amount_minor").notNull(),
    currency: text("currency").notNull(),
    voidedAt: at("voided_at"),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("service_charge_corrections_villa_idx").on(t.villaId, t.month)],
);

export const serviceChargeRuns = pgTable(
  "service_charge_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "restrict" }),
    month: date("month").notNull(),
    currency: text("currency").notNull(),
    totalMinor: money("total_minor").notNull(),
    issuedBy: by("issued_by"),
    issuedAt: at("issued_at").notNull().defaultNow(),
    cancelledBy: by("cancelled_by"),
    cancelledAt: at("cancelled_at"),
  },
  (t) => [index("service_charge_runs_org_idx").on(t.organizationId, t.month)],
);

export const serviceChargeBills = pgTable(
  "service_charge_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "restrict" }),
    runId: uuid("run_id").notNull().references(() => serviceChargeRuns.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "restrict" }),
    areaSqm: numeric("area_sqm", { precision: 10, scale: 2 }),
    areaPercent: numeric("area_percent", { precision: 7, scale: 4 }),
    cleaningsIncluded: integer("cleanings_included").notNull(),
    cleaningsDone: integer("cleanings_done").notNull(),
    serviceMinor: money("service_minor").notNull(),
    utilitiesMinor: money("utilities_minor").notNull(),
    extrasMinor: money("extras_minor").notNull(),
  },
  (t) => [unique("service_charge_bills_run_id_villa_id_key").on(t.runId, t.villaId), index("service_charge_bills_villa_idx").on(t.villaId)],
);

export const serviceChargeBillLines = pgTable(
  "service_charge_bill_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    billId: uuid("bill_id").notNull().references(() => serviceChargeBills.id, { onDelete: "cascade" }),
    sort: integer("sort").notNull(),
    section: text("section").$type<"service" | "utility" | "extra">().notNull(),
    category: text("category").notNull(),
    name: text("name").notNull(),
    detail: text("detail"),
    amountMinor: money("amount_minor").notNull(),
  },
  (t) => [index("service_charge_bill_lines_bill_idx").on(t.billId, t.sort)],
);

export const serviceChargeRunExpenses = pgTable(
  "service_charge_run_expenses",
  {
    runId: uuid("run_id").notNull().references(() => serviceChargeRuns.id, { onDelete: "cascade" }),
    expenseLineId: uuid("expense_line_id").notNull().references(() => expenseLines.id, { onDelete: "restrict" }),
    chargedMinor: money("charged_minor").notNull(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.expenseLineId] }), index("service_charge_run_expenses_line_idx").on(t.expenseLineId)],
);

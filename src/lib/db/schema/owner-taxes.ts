/** Owner terms, taxes to pay and the sheets expenses are read from (migration 0262). */
import { sql } from "drizzle-orm";
import { boolean, bigint, date, index, jsonb, numeric, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { owners } from "./ownership";
import { villas } from "./projects";
import { organizations } from "./saas";

const org = () => uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" });
const by = (column: string) => uuid(column).references(() => appUsers.id, { onDelete: "set null" });
const at = (column: string) => timestamp(column, { withTimezone: true });

export const ownerTaxTerms = pgTable(
  "owner_tax_terms",
  {
    ownerId: uuid("owner_id").primaryKey().references(() => owners.id, { onDelete: "cascade" }),
    organizationId: org(),
    origin: text("origin").$type<"local" | "foreign">(),
    taxResident: boolean("tax_resident"),
    holding: text("holding").$type<"personal" | "local_company" | "foreign_owned_company" | "company_abroad">(),
    companyName: text("company_name"),
    hasNpwp: boolean("has_npwp"),
    npwpEncrypted: text("npwp_encrypted"),
    npwpLast4: text("npwp_last4"),
    taxPaidBy: text("tax_paid_by").$type<"owner" | "company">(),
    /** Migration 0290: the owner confirmed in writing that they pay the tax themselves, and where that is kept. */
    selfPayConfirmedOn: date("self_pay_confirmed_on"),
    selfPayProof: text("self_pay_proof"),
    notes: text("notes"),
    confirmedByName: text("confirmed_by_name"),
    confirmedOn: date("confirmed_on"),
    updatedBy: by("updated_by"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("owner_tax_terms_org_idx").on(t.organizationId)],
);

export const ownerTaxRules = pgTable(
  "owner_tax_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    ownerId: uuid("owner_id").notNull().references(() => owners.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    percent: numeric("percent", { precision: 6, scale: 3 }).notNull(),
    base: text("base").$type<"gross" | "net">().notNull(),
    paidBy: text("paid_by").$type<"company" | "owner">().notNull(),
    fromMonth: date("from_month").notNull(),
    toMonth: date("to_month"),
    dueDay: smallint("due_day"),
    archivedAt: at("archived_at"),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("owner_tax_rules_owner_idx").on(t.organizationId, t.ownerId)],
);

export const taxDues = pgTable(
  "tax_dues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    ownerId: uuid("owner_id").references(() => owners.id, { onDelete: "restrict" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    periodMonth: date("period_month").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    dueOn: date("due_on"),
    paidBy: text("paid_by").$type<"company" | "owner">().notNull().default("company"),
    sourceKey: text("source_key"),
    note: text("note"),
    cancelledAt: at("cancelled_at"),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("tax_dues_org_month_idx").on(t.organizationId, t.periodMonth),
    index("tax_dues_owner_idx").on(t.ownerId),
    uniqueIndex("tax_dues_source_uniq").on(t.organizationId, t.sourceKey).where(sql`source_key IS NOT NULL`),
  ],
);

export const taxPayments = pgTable(
  "tax_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    dueId: uuid("due_id").notNull().references(() => taxDues.id, { onDelete: "restrict" }),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    paidOn: date("paid_on").notNull(),
    reference: text("reference"),
    voidedAt: at("voided_at"),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("tax_payments_due_idx").on(t.dueId), index("tax_payments_org_idx").on(t.organizationId, t.paidOn)],
);

export const expenseSheets = pgTable(
  "expense_sheets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    sheetId: text("sheet_id").notNull(),
    gid: text("gid").notNull(),
    settings: jsonb("settings").notNull(),
    lastReadAt: at("last_read_at").notNull().defaultNow(),
    createdBy: by("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [unique("expense_sheets_organization_id_sheet_id_gid_key").on(t.organizationId, t.sheetId, t.gid)],
);

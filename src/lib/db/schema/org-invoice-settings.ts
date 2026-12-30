import { pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";

/**
 * Invoice issuer and bank details (migration 0244). One row per org. A field
 * that is empty is omitted from the invoice; nothing is ever defaulted.
 */
export const orgInvoiceSettings = pgTable(
  "org_invoice_settings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    legalName: text("legal_name"),
    address: text("address"),
    taxId: text("tax_id"),
    billingEmail: text("billing_email"),
    billingPhone: text("billing_phone"),
    bankName: text("bank_name"),
    bankAccountName: text("bank_account_name"),
    bankAccountNumber: text("bank_account_number"),
    bankSwift: text("bank_swift"),
    paymentNote: text("payment_note"),
    /** Party to owner agreements (migration 0300): NIB and who signs. */
    registrationNumber: text("registration_number"),
    signatoryName: text("signatory_name"),
    signatoryTitle: text("signatory_title"),
    updatedByUserId: uuid("updated_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("org_invoice_settings_org_uidx").on(t.organizationId)],
);

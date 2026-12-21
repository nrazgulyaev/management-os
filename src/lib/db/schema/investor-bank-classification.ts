import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { investors } from "./investor-capital";
import { organizations } from "./saas";

/** Wave 10 D (migration 0238). Account numbers are stored encrypted. */
export const investorBankAccountRequests = pgTable(
  "investor_bank_account_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    investorId: uuid("investor_id")
      .notNull()
      .references(() => investors.id, { onDelete: "restrict" }),
    holderName: text("holder_name").notNull(),
    bankName: text("bank_name").notNull(),
    accountNumberEnc: text("account_number_enc").notNull(),
    accountLast4: text("account_last4").notNull(),
    swiftCode: text("swift_code"),
    currency: text("currency").notNull(),
    country: text("country").notNull(),
    /** pending | approved | rejected | cancelled */
    status: text("status").notNull().default("pending"),
    submittedByAppUserId: uuid("submitted_by_app_user_id").references(
      () => appUsers.id,
      { onDelete: "set null" },
    ),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    decidedByAppUserId: uuid("decided_by_app_user_id").references(
      () => appUsers.id,
      { onDelete: "set null" },
    ),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    usableFrom: timestamp("usable_from", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("investor_bank_req_investor_idx").on(t.organizationId, t.investorId, t.status)],
);

export const investorClassifications = pgTable("investor_classifications", {
  investorId: uuid("investor_id")
    .primaryKey()
    .references(() => investors.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id),
  investorKind: text("investor_kind").notNull().default("individual"),
  residencyStatus: text("residency_status").notNull().default("non_resident"),
  taxResidencyCountry: text("tax_residency_country"),
  accreditation: text("accreditation").notNull().default("none"),
  accreditationEvidence: text("accreditation_evidence"),
  isPep: boolean("is_pep").notNull().default(false),
  pepNote: text("pep_note"),
  sourceOfFunds: text("source_of_funds"),
  updatedByAppUserId: uuid("updated_by_app_user_id").references(
    () => appUsers.id,
    { onDelete: "set null" },
  ),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

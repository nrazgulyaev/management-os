import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appUsers } from "./identity";
import { documents } from "./documents";
import { organizations } from "./saas";
import { capitalCommitments, investors } from "./investor-capital";

/**
 * Migration 0195 — investor KYC (manual review) + investor e-signature on a
 * capital commitment. No external provider: `method` / `providerRef` are the
 * seam a future provider (e.g. Privy.id) plugs into.
 */

export const investorKycSubmissions = pgTable(
  "investor_kyc_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    investorId: uuid("investor_id")
      .notNull()
      .references(() => investors.id, { onDelete: "restrict" }),
    /** 'individual' | 'company' */
    entityKind: text("entity_kind").notNull().default("individual"),
    /** 'submitted' | 'approved' | 'rejected' */
    status: text("status").notNull().default("submitted"),
    /** 'manual' now; a provider id later. */
    method: text("method").notNull().default("manual"),
    providerRef: text("provider_ref"),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => appUsers.id, {
      onDelete: "set null",
    }),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("investor_kyc_submissions_investor_idx").on(t.investorId, t.submittedAt),
    index("investor_kyc_submissions_org_idx").on(t.organizationId),
  ],
);

export const investorKycDocuments = pgTable(
  "investor_kyc_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    investorId: uuid("investor_id")
      .notNull()
      .references(() => investors.id, { onDelete: "restrict" }),
    /** NULL while staged (uploaded, not yet submitted). */
    submissionId: uuid("submission_id").references(
      () => investorKycSubmissions.id,
      { onDelete: "cascade" },
    ),
    /** 'id_document' | 'proof_of_address' | 'company_deed' | 'company_nib' */
    docKind: text("doc_kind").notNull(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("investor_kyc_documents_document_unique").on(t.documentId),
    uniqueIndex("investor_kyc_documents_staged_kind_unique")
      .on(t.investorId, t.docKind)
      .where(sql`submission_id IS NULL`),
    index("investor_kyc_documents_investor_idx").on(t.investorId),
    index("investor_kyc_documents_submission_idx").on(t.submissionId),
  ],
);

export const investorCommitmentSignatures = pgTable(
  "investor_commitment_signatures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    commitmentId: uuid("commitment_id")
      .notNull()
      .references(() => capitalCommitments.id, { onDelete: "restrict" }),
    investorId: uuid("investor_id")
      .notNull()
      .references(() => investors.id, { onDelete: "restrict" }),
    investorCode: text("investor_code").notNull(),
    signerName: text("signer_name").notNull(),
    signerEmail: text("signer_email"),
    /** 'typed_name' now; a provider method ('privy', ...) later. */
    method: text("method").notNull().default("typed_name"),
    providerRef: text("provider_ref"),
    consentText: text("consent_text").notNull(),
    /** SHA-256 hex of the canonical agreement payload. */
    agreementHash: text("agreement_hash").notNull(),
    agreementPayload: jsonb("agreement_payload").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    signedAt: timestamp("signed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("investor_commitment_signatures_commitment_investor_unique").on(
      t.commitmentId,
      t.investorId,
    ),
    index("investor_commitment_signatures_investor_idx").on(t.investorId),
    index("investor_commitment_signatures_org_idx").on(t.organizationId),
  ],
);

export type InvestorKycSubmission = typeof investorKycSubmissions.$inferSelect;
export type InvestorKycDocument = typeof investorKycDocuments.$inferSelect;
export type InvestorCommitmentSignature =
  typeof investorCommitmentSignatures.$inferSelect;

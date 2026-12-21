import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appUsers } from "./identity";
import { organizations } from "./saas";
import { investors } from "./investor-capital";
import { contractGroups } from "./sales";

/** Migration 0224 — buyer-contract e-signature envelopes (see SQL header). */
export const esignEnvelopes = pgTable(
  "esign_envelopes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    /** NULL for investor envelopes (migration 0230). */
    contractGroupId: uuid("contract_group_id").references(() => contractGroups.id, { onDelete: "cascade" }),
    /** 'contract_group' (buyer) | 'investor_commitment' (migration 0230). */
    subjectType: text("subject_type").notNull().default("contract_group"),
    /** contract_groups.id or capital_commitments.id, per subject_type. */
    subjectId: uuid("subject_id"),
    /** The signing investor (investor_commitment envelopes only). */
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "restrict" }),
    provider: text("provider").notNull().default("internal"),
    providerRef: text("provider_ref"),
    status: text("status").notNull().default("sent"),
    documentTitle: text("document_title").notNull(),
    documentSnapshot: jsonb("document_snapshot").notNull(),
    documentHash: text("document_hash").notNull(),
    signerName: text("signer_name").notNull(),
    signerEmail: text("signer_email").notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }).notNull(),
    otpHash: text("otp_hash"),
    otpSalt: text("otp_salt"),
    otpExpiresAt: timestamp("otp_expires_at", { withTimezone: true }),
    otpAttempts: integer("otp_attempts").notNull().default(0),
    otpSentCount: integer("otp_sent_count").notNull().default(0),
    otpChannel: text("otp_channel"),
    otpLastSentAt: timestamp("otp_last_sent_at", { withTimezone: true }),
    sentBy: uuid("sent_by").references(() => appUsers.id, { onDelete: "set null" }),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    firstViewedAt: timestamp("first_viewed_at", { withTimezone: true }),
    otpVerifiedAt: timestamp("otp_verified_at", { withTimezone: true }),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    typedName: text("typed_name"),
    consentText: text("consent_text"),
    signedIp: text("signed_ip"),
    signedUserAgent: text("signed_user_agent"),
    voidedReason: text("voided_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("esign_envelopes_token_hash_unique").on(t.tokenHash),
    index("esign_envelopes_org_group_idx").on(t.organizationId, t.contractGroupId),
    uniqueIndex("esign_envelopes_one_live_per_group")
      .on(t.contractGroupId)
      .where(sql`status IN ('sent', 'viewed', 'otp_verified')`),
    uniqueIndex("esign_envelopes_one_live_per_commitment")
      .on(t.subjectId)
      .where(sql`subject_type = 'investor_commitment' AND status IN ('sent', 'viewed', 'otp_verified')`),
    index("esign_envelopes_org_investor_idx").on(t.organizationId, t.investorId),
    index("esign_envelopes_org_subject_idx").on(t.organizationId, t.subjectType, t.subjectId),
  ],
);

export const esignEvents = pgTable(
  "esign_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    envelopeId: uuid("envelope_id")
      .notNull()
      .references(() => esignEnvelopes.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    detail: jsonb("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("esign_events_envelope_idx").on(t.envelopeId, t.createdAt),
    index("esign_events_org_idx").on(t.organizationId),
  ],
);

export type EsignEnvelope = typeof esignEnvelopes.$inferSelect;
export type EsignEvent = typeof esignEvents.$inferSelect;

import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations, apiKeys } from "./saas";
import { villas } from "./projects";
import { directBookingHolds, directBookingRequests } from "./direct-booking";

/** Wave 10 — idempotent partner inquiries (migration 0239). */
export const partnerInquiries = pgTable(
  "partner_inquiries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    apiKeyId: uuid("api_key_id")
      .notNull()
      .references(() => apiKeys.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    requestFingerprint: text("request_fingerprint").notNull(),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    holdId: uuid("hold_id").references(() => directBookingHolds.id, { onDelete: "set null" }),
    requestId: uuid("request_id").references(() => directBookingRequests.id, { onDelete: "set null" }),
    partnerReference: text("partner_reference"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("partner_inquiries_key_idem_uidx").on(t.apiKeyId, t.idempotencyKey),
    index("partner_inquiries_org_idx").on(t.organizationId, sql`${t.createdAt} DESC`),
    index("partner_inquiries_hold_idx").on(t.holdId),
  ],
);

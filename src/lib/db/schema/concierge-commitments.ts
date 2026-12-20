import {
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";

/** Wave 8 (migration 0226): promises staff made to guests, extracted from outbound chat messages. */
export const conciergeCommitments = pgTable(
  "concierge_commitments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** concierge | thread */
    sourceKind: text("source_kind").notNull(),
    sourceMessageId: uuid("source_message_id").notNull(),
    seq: integer("seq").notNull().default(0),
    sessionId: uuid("session_id"),
    threadId: uuid("thread_id"),
    bookingId: uuid("booking_id"),
    guestId: uuid("guest_id"),
    villaId: uuid("villa_id"),
    text: text("text").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    ownerUserId: uuid("owner_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    /** open | done | dismissed */
    status: text("status").notNull().default("open"),
    confidence: numeric("confidence", { precision: 3, scale: 2 }).notNull().default("0.5"),
    /** ai | heuristic */
    extractedBy: text("extracted_by").notNull().default("heuristic"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("concierge_commitments_source_uidx").on(t.organizationId, t.sourceKind, t.sourceMessageId, t.seq),
    index("concierge_commitments_org_status_due_idx").on(t.organizationId, t.status, t.dueAt),
    index("concierge_commitments_booking_idx").on(t.organizationId, t.bookingId),
    index("concierge_commitments_session_idx").on(t.organizationId, t.sessionId),
  ],
);

export const conciergeCommitmentScans = pgTable(
  "concierge_commitment_scans",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    sourceKind: text("source_kind").notNull(),
    sourceMessageId: uuid("source_message_id").notNull(),
    method: text("method").notNull(),
    found: integer("found").notNull().default(0),
    scannedAt: timestamp("scanned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.sourceKind, t.sourceMessageId] })],
);

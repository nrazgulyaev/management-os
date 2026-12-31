/**
 * Live channels (migration 0251): the company's delivery account, each villa's
 * listing, the outbox, booking changes as they arrived, alerts, listing cards.
 *
 * Rows of `channel_outbox` are written by database triggers, in the transaction
 * that changed a booking, a hold, a block, an owner stay or a price. App code only
 * adds rows for a full resend.
 */
import { sql } from "drizzle-orm";
import { bigint, date, integer, jsonb, pgTable, text, time, timestamp, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { villas } from "./projects";
import { organizations } from "./saas";
import { channelReservations } from "./channel-manager";
import { villaSalesTypes } from "./sales-types";

const at = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid("id").primaryKey().defaultRandom();
const orgId = () =>
  uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" });
/** Set when it is not one villa but a type of identical villas (migration 0315). */
const salesTypeId = () => uuid("sales_type_id").references(() => villaSalesTypes.id, { onDelete: "cascade" });
/** The type, or else the villa. */
const unitId = () => uuid("unit_id").generatedAlwaysAs(sql`coalesce(sales_type_id, villa_id)`).notNull();
const person = (name: string) => uuid(name).references(() => appUsers.id, { onDelete: "set null" });

export const channelTransportAccounts = pgTable("channel_transport_accounts", {
  id: id(),
  organizationId: orgId().unique(),
  provider: text("provider").$type<"channex">().notNull(),
  environment: text("environment").$type<"staging" | "production">().notNull(),
  /** Encrypted envelope, see credentials-crypto.ts. */
  credentials: jsonb("credentials").notNull(),
  /** Keyed hash of the API key: two companies may not share one. */
  keyFingerprint: text("key_fingerprint").unique(),
  externalGroupId: text("external_group_id"),
  /** Encrypted envelope. */
  webhookSecret: jsonb("webhook_secret"),
  externalWebhookId: text("external_webhook_id"),
  status: text("status").$type<"active" | "error" | "disabled">().notNull().default("active"),
  lastError: text("last_error"),
  lastCheckedAt: at("last_checked_at"),
  lastFeedAt: at("last_feed_at"),
  /** A webhook said there is something new. */
  feedSignalAt: at("feed_signal_at"),
  feedLeaseUntil: at("feed_lease_until"),
  /** Messages and reviews are read apart from bookings: trouble with one must not stop the other. */
  lastMessagesAt: at("last_messages_at"),
  messagesLeaseUntil: at("messages_lease_until"),
  messagesError: text("messages_error"),
  sendingStoppedAt: at("sending_stopped_at"),
  sendingStoppedBy: person("sending_stopped_by"),
  createdBy: person("created_by"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const channelVillaLinks = pgTable("channel_villa_links", {
  id: id(),
  organizationId: orgId(),
  /** Null for a type. */
  villaId: uuid("villa_id")
    .unique()
    .references(() => villas.id, { onDelete: "cascade" }),
  salesTypeId: salesTypeId(),
  unitId: unitId(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => channelTransportAccounts.id, { onDelete: "cascade" }),
  externalPropertyId: text("external_property_id").notNull(),
  externalRoomTypeId: text("external_room_type_id").notNull(),
  currency: text("currency").notNull(),
  /** observe: work out what would be sent and record it. live: send it. */
  mode: text("mode").$type<"observe" | "live">().notNull().default("observe"),
  wentLiveAt: at("went_live_at"),
  wentLiveBy: person("went_live_by"),
  sendingStoppedAt: at("sending_stopped_at"),
  sendingStoppedBy: person("sending_stopped_by"),
  /** One worker per villa at a time. */
  leaseToken: uuid("lease_token"),
  leaseUntil: at("lease_until"),
  lastSentAt: at("last_sent_at"),
  lastReconciledAt: at("last_reconciled_at"),
  lastDriftCount: integer("last_drift_count"),
  /** Messages and reviews of this villa are read and answered here. */
  messagesEnabledAt: at("messages_enabled_at"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export type OutboxKind = "availability" | "rates" | "restrictions" | "message" | "review_reply" | "content";
export type OutboxStatus = "pending" | "sent" | "observed" | "needs_person" | "dropped";

export const channelOutbox = pgTable("channel_outbox", {
  id: id(),
  version: bigint("version", { mode: "number" }).generatedAlwaysAsIdentity(),
  organizationId: orgId(),
  villaId: uuid("villa_id").references(() => villas.id, { onDelete: "cascade" }),
  salesTypeId: salesTypeId(),
  unitId: unitId(),
  channel: text("channel"),
  kind: text("kind").$type<OutboxKind>().notNull(),
  dateFrom: date("date_from"),
  /** Not included. */
  dateTo: date("date_to"),
  mergeKey: text("merge_key").notNull(),
  reason: text("reason").notNull(),
  status: text("status").$type<OutboxStatus>().notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: at("next_attempt_at").notNull().defaultNow(),
  lastError: text("last_error"),
  lastErrorCode: text("last_error_code"),
  externalTaskId: text("external_task_id"),
  correlationId: uuid("correlation_id").notNull().defaultRandom(),
  batchId: uuid("batch_id"),
  result: jsonb("result"),
  /** For kind message and review_reply. Plain ids: these tables import this file. */
  messageId: uuid("message_id"),
  reviewId: uuid("review_id"),
  leaseUntil: at("lease_until"),
  createdAt: at("created_at").notNull().defaultNow(),
  finishedAt: at("finished_at"),
});

export type RevisionState = "received" | "applied" | "superseded" | "unmapped" | "failed";

export const channelRevisions = pgTable("channel_revisions", {
  id: id(),
  organizationId: orgId(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => channelTransportAccounts.id, { onDelete: "cascade" }),
  externalRevisionId: text("external_revision_id").notNull(),
  externalBookingId: text("external_booking_id").notNull(),
  externalPropertyId: text("external_property_id"),
  channel: text("channel"),
  villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
  revisedAt: at("revised_at").notNull(),
  /** Holds guest details; emptied after the retention period. */
  payload: jsonb("payload"),
  state: text("state").$type<RevisionState>().notNull().default("received"),
  outcome: text("outcome"),
  channelReservationId: uuid("channel_reservation_id").references(() => channelReservations.id, { onDelete: "set null" }),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  correlationId: uuid("correlation_id").notNull().defaultRandom(),
  receivedAt: at("received_at").notNull().defaultNow(),
  acknowledgedAt: at("acknowledged_at"),
  appliedAt: at("applied_at"),
});

export type ChannelAlertKind =
  | "sending_stuck"
  | "rejected"
  | "double_booking"
  | "disconnected"
  | "unmapped_booking"
  | "no_prices"
  | "booking_failed"
  | "drift"
  | "message_failed"
  | "messages_off";

export const channelAlerts = pgTable("channel_alerts", {
  id: id(),
  organizationId: orgId(),
  villaId: uuid("villa_id").references(() => villas.id, { onDelete: "cascade" }),
  salesTypeId: salesTypeId(),
  channel: text("channel"),
  kind: text("kind").$type<ChannelAlertKind>().notNull(),
  dedupeKey: text("dedupe_key").notNull(),
  title: text("title").notNull(),
  detail: text("detail"),
  openedAt: at("opened_at").notNull().defaultNow(),
  lastSeenAt: at("last_seen_at").notNull().defaultNow(),
  notifiedAt: at("notified_at"),
  resolvedAt: at("resolved_at"),
});

export interface ListingBed {
  room: string;
  type: string;
  count: number;
}

export const villaListingProfiles = pgTable("villa_listing_profiles", {
  villaId: uuid("villa_id")
    .primaryKey()
    .references(() => villas.id, { onDelete: "cascade" }),
  organizationId: orgId(),
  title: text("title"),
  summary: text("summary"),
  description: text("description"),
  amenities: text("amenities").array().notNull().default(sql`'{}'`),
  maxGuests: integer("max_guests"),
  beds: jsonb("beds").$type<ListingBed[]>().notNull().default([]),
  houseRules: text("house_rules"),
  checkInFrom: time("check_in_from"),
  checkOutUntil: time("check_out_until"),
  cancellationPolicy: text("cancellation_policy"),
  /** Migration 0259. Days before check-in until which cancelling is free; null = not promised. */
  freeCancelDays: integer("free_cancel_days"),
  /** The address as a local driver reads it, in Indonesian. */
  driverAddress: text("driver_address"),
  updatedBy: person("updated_by"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export type ChannelTransportAccount = typeof channelTransportAccounts.$inferSelect;
export type ChannelVillaLink = typeof channelVillaLinks.$inferSelect;
export type ChannelOutboxRow = typeof channelOutbox.$inferSelect;
export type ChannelRevision = typeof channelRevisions.$inferSelect;
export type ChannelAlert = typeof channelAlerts.$inferSelect;
export type VillaListingProfile = typeof villaListingProfiles.$inferSelect;

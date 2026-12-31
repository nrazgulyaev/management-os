/**
 * Stage 6.P2.A — Unified messaging schema.
 *
 * 4 tables (migration 0078):
 *   - conversation_threads     unified threads across messaging channels
 *   - conversation_messages    individual messages with channel + direction
 *   - message_templates        reusable per-channel templates
 *   - auto_response_rules      keyword/first_message/after_hours triggers
 *
 * RLS: per-org isolation via is_in_user_organization() (Stage 5.J helper).
 */

import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  bigint,
  integer,
  boolean,
  jsonb,
  index,
} from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";
import { contacts } from "./contacts";
import { bookings } from "./bookings";
import { villas } from "./projects";
import { villaSalesTypes } from "./sales-types";
import { channelTransportAccounts } from "./channel-delivery";

// ---------------------------------------------------------------------------
// conversation_threads
// ---------------------------------------------------------------------------
export const conversationThreads = pgTable(
  "conversation_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").references(() => contacts.id, {
      onDelete: "set null",
    }),

    /** MessagingChannel[] — which channels have been used in this thread. */
    channelsUsed: text("channels_used").array().notNull().default(sql`'{}'`),
    primaryChannel: text("primary_channel"),

    /** { "whatsapp": "+62...", "telegram": "12345", ... } */
    externalIdentifiers: jsonb("external_identifiers")
      .notNull()
      .default(sql`'{}'::jsonb`),

    /** ThreadStatus FSM */
    status: text("status").notNull().default("active"),

    assignedToUserId: uuid("assigned_to_user_id").references(() => appUsers.id, {
      onDelete: "set null",
    }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),

    totalMessages: integer("total_messages").notNull().default(0),
    unreadCount: integer("unread_count").notNull().default(0),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
    lastOutboundAt: timestamp("last_outbound_at", { withTimezone: true }),

    subject: text("subject"),
    tags: text("tags").array(),

    /** Known for platform conversations; others find the booking through the contact. */
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
    /** Written about a type of identical villas: answered through the type's listing (migration 0315). */
    salesTypeId: uuid("sales_type_id").references(() => villaSalesTypes.id, { onDelete: "set null" }),
    transportAccountId: uuid("transport_account_id").references(() => channelTransportAccounts.id, { onDelete: "set null" }),
    externalThreadId: text("external_thread_id"),
    /** The booking on the delivery side: it can arrive later than the message. */
    externalBookingId: text("external_booking_id"),
    /** What the other side had when we last read the thread. */
    externalState: text("external_state"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("conversation_threads_org_idx").on(t.organizationId),
    index("conversation_threads_status_idx").on(t.status),
    index("conversation_threads_last_message_idx").on(
      sql`${t.lastMessageAt} DESC`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// conversation_messages
// ---------------------------------------------------------------------------
export const conversationMessages = pgTable(
  "conversation_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => conversationThreads.id, { onDelete: "cascade" }),

    /** MessagingChannel */
    channel: text("channel").notNull(),
    /** Platform's message ID — idempotency key. */
    externalMessageId: text("external_message_id"),
    externalThreadId: text("external_thread_id"),

    /** 'inbound' | 'outbound' */
    direction: text("direction").notNull(),

    senderExternalId: text("sender_external_id"),
    senderDisplayName: text("sender_display_name"),
    senderUserId: uuid("sender_user_id").references(() => appUsers.id, {
      onDelete: "set null",
    }),

    recipientExternalId: text("recipient_external_id"),

    /** ContentType FSM — see CHECK in migration */
    contentType: text("content_type").notNull().default("text"),
    contentText: text("content_text"),
    contentMediaUrl: text("content_media_url"),
    contentMediaThumbnailUrl: text("content_media_thumbnail_url"),
    contentMetadata: jsonb("content_metadata"),

    replyToExternalId: text("reply_to_external_id"),
    replyToMessageId: uuid("reply_to_message_id"),

    /** MessageStatus FSM */
    status: text("status").notNull().default("pending"),
    errorMessage: text("error_message"),

    sentAt: timestamp("sent_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    /** A scheduled message leaves at this time. */
    sendAfter: timestamp("send_after", { withTimezone: true }),
    /** Who wrote it when it was not a person here. */
    origin: text("origin").$type<"automation" | "auto_reply" | "platform">(),
    language: text("language"),
    /** Incoming: our translation. Outgoing: what the person typed before translation. */
    translatedText: text("translated_text"),
    translatedLanguage: text("translated_language"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    /** An incoming message is read once for an arrival or departure time (0261). */
    stayTimeReadAt: timestamp("stay_time_read_at", { withTimezone: true }),

    /** Per-channel cost. Telegram free; WhatsApp Business charges per
     *  conversation; Resend / Gmail vary. */
    costMinor: bigint("cost_minor", { mode: "bigint" }),
    costCurrency: text("cost_currency"),

    rawPayload: jsonb("raw_payload"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("conversation_messages_thread_idx").on(t.threadId),
    index("conversation_messages_direction_idx").on(t.direction),
    index("conversation_messages_status_idx").on(t.status),
    // PERF: org-scoped message reads had no org index (this is the highest-
    // volume messaging table).
    index("conversation_messages_org_idx").on(t.organizationId),
  ],
);

// ---------------------------------------------------------------------------
// message_templates
// ---------------------------------------------------------------------------
export const messageTemplates = pgTable(
  "message_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),

    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description"),

    supportedChannels: text("supported_channels").array().notNull(),

    /** { "whatsapp": "Hi {{guest_name}}", "email": "<html>..." } */
    contentPerChannel: jsonb("content_per_channel")
      .notNull()
      .default(sql`'{}'::jsonb`),

    whatsappTemplateName: text("whatsapp_template_name"),
    whatsappTemplateStatus: text("whatsapp_template_status"),

    variables: text("variables").array().notNull().default(sql`'{}'`),

    /** TemplateStatus FSM */
    status: text("status").notNull().default("draft"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("message_templates_org_idx").on(t.organizationId),
    index("message_templates_status_idx").on(t.status),
  ],
);

// ---------------------------------------------------------------------------
// auto_response_rules
// ---------------------------------------------------------------------------
export const autoResponseRules = pgTable(
  "auto_response_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),

    name: text("name").notNull(),
    description: text("description"),

    channels: text("channels").array().notNull(),
    /** TriggerType */
    triggerType: text("trigger_type").notNull(),
    triggerConfig: jsonb("trigger_config").notNull(),

    /** ActionType */
    actionType: text("action_type").notNull(),
    actionConfig: jsonb("action_config").notNull(),

    throttleWindowMinutes: integer("throttle_window_minutes")
      .notNull()
      .default(60),
    priority: integer("priority").notNull().default(100),

    /** Set for "answer this topic for this villa from its facts" (trigger_type 'topic'). */
    villaId: uuid("villa_id").references(() => villas.id, { onDelete: "cascade" }),
    topic: text("topic").$type<"wifi" | "address" | "times" | "parking">(),

    isActive: boolean("is_active").notNull().default(true),

    triggerCount: integer("trigger_count").notNull().default(0),
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("auto_response_rules_org_idx").on(t.organizationId),
    index("auto_response_rules_active_idx").on(t.isActive, t.priority),
  ],
);

/** Company-wide messaging settings (0253). `autoRepliesOn` is the master switch. */
export const orgMessagingSettings = pgTable("org_messaging_settings", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  autoRepliesOn: boolean("auto_replies_on").notNull().default(false),
  /** The language the team reads. */
  teamLanguage: text("team_language").notNull().default("en"),
  /** Read arrival and departure times out of every guest message (0261). */
  readStayTimes: boolean("read_stay_times").notNull().default(false),
  updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per guest message that was looked at: what was decided and why. */
export const autoReplyDecisions = pgTable("auto_reply_decisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  inboundMessageId: uuid("inbound_message_id")
    .notNull()
    .unique()
    .references(() => conversationMessages.id, { onDelete: "cascade" }),
  threadId: uuid("thread_id")
    .notNull()
    .references(() => conversationThreads.id, { onDelete: "cascade" }),
  villaId: uuid("villa_id").references(() => villas.id, { onDelete: "set null" }),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
  topic: text("topic"),
  decision: text("decision").$type<"answered" | "to_person">().notNull(),
  reason: text("reason").notNull(),
  /** Labels of the facts used, never the password itself. */
  sources: jsonb("sources").$type<string[]>().notNull().default([]),
  replyMessageId: uuid("reply_message_id").references(() => conversationMessages.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Type exports
// ---------------------------------------------------------------------------
export type ConversationThread = typeof conversationThreads.$inferSelect;
export type NewConversationThread = typeof conversationThreads.$inferInsert;
export type ConversationMessage = typeof conversationMessages.$inferSelect;
export type NewConversationMessage = typeof conversationMessages.$inferInsert;
export type MessageTemplate = typeof messageTemplates.$inferSelect;
export type NewMessageTemplate = typeof messageTemplates.$inferInsert;
export type AutoResponseRule = typeof autoResponseRules.$inferSelect;
export type NewAutoResponseRule = typeof autoResponseRules.$inferInsert;

// ---------------------------------------------------------------------------
// String-union types — mirror SQL CHECK constraints. Updates require
// editing both files.
// ---------------------------------------------------------------------------

export type MessagingChannel =
  | "whatsapp"
  | "telegram"
  | "instagram"
  | "facebook_messenger"
  | "email"
  | "sms"
  | "internal_note"
  | PlatformChannel;

/** Conversations that live on a booking platform. */
export type PlatformChannel = "airbnb" | "booking_com" | "expedia" | "agoda" | "trip_com" | "vrbo" | "hotels_com";
export const PLATFORM_CHANNELS: readonly PlatformChannel[] = ["airbnb", "booking_com", "expedia", "agoda", "trip_com", "vrbo", "hotels_com"];
export const isPlatformChannel = (c: string): c is PlatformChannel => (PLATFORM_CHANNELS as readonly string[]).includes(c);

export const MESSAGING_CHANNELS: readonly MessagingChannel[] = [
  "whatsapp",
  "telegram",
  "instagram",
  "facebook_messenger",
  "email",
  "sms",
  "internal_note",
  ...PLATFORM_CHANNELS,
] as const;

export type ThreadStatus =
  | "active"
  | "archived"
  | "spam"
  | "pending_assignment";

export const THREAD_STATUSES: readonly ThreadStatus[] = [
  "active",
  "archived",
  "spam",
  "pending_assignment",
] as const;

export type MessageDirection = "inbound" | "outbound";

export type MessageContentType =
  | "text"
  | "image"
  | "document"
  | "audio"
  | "video"
  | "location"
  | "contact"
  | "sticker"
  | "template_message"
  | "reaction"
  | "reply"
  | "system";

export const MESSAGE_CONTENT_TYPES: readonly MessageContentType[] = [
  "text",
  "image",
  "document",
  "audio",
  "video",
  "location",
  "contact",
  "sticker",
  "template_message",
  "reaction",
  "reply",
  "system",
] as const;

export type MessageStatus =
  | "pending"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "received"
  | "scheduled"
  | "cancelled";

export const MESSAGE_STATUSES: readonly MessageStatus[] = [
  "pending",
  "sent",
  "delivered",
  "read",
  "failed",
  "received",
  "scheduled",
  "cancelled",
] as const;

export type TemplateStatus = "draft" | "active" | "archived";

export type WhatsappTemplateStatus = "pending" | "approved" | "rejected";

export type AutoResponseTriggerType =
  | "keyword"
  | "first_message"
  | "after_hours"
  | "no_response_timeout"
  | "topic";

export const AUTO_RESPONSE_TRIGGER_TYPES: readonly AutoResponseTriggerType[] = [
  "keyword",
  "first_message",
  "after_hours",
  "no_response_timeout",
  "topic",
] as const;

export type AutoResponseActionType =
  | "send_template"
  | "send_text"
  | "assign_to_user"
  | "add_tag"
  | "answer_from_facts";

export const AUTO_RESPONSE_ACTION_TYPES: readonly AutoResponseActionType[] = [
  "send_template",
  "send_text",
  "assign_to_user",
  "add_tag",
  "answer_from_facts",
] as const;

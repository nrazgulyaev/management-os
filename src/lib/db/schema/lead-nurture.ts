import { boolean, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";
import { projects } from "./projects";
import { contactRoles, contacts } from "./contacts";

/** Lead nurture sequences + speed-to-lead SLA (migration 0209). */
export const nurtureSequences = pgTable(
  "nurture_sequences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    isActive: boolean("is_active").notNull().default(false),
    autoEnrollNewLeads: boolean("auto_enroll_new_leads").notNull().default(false),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [index("nurture_sequences_org_idx").on(t.organizationId)],
);

export const nurtureSteps = pgTable(
  "nurture_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    sequenceId: uuid("sequence_id").notNull().references(() => nurtureSequences.id, { onDelete: "cascade" }),
    stepOrder: integer("step_order").notNull(),
    /** 'whatsapp' | 'email' */
    channel: text("channel").notNull(),
    delayHours: integer("delay_hours").notNull().default(24),
    subject: text("subject"),
    body: text("body").notNull(),
    /** Twilio Content template SID (HX…) used outside the 24h WhatsApp window. */
    whatsappContentSid: text("whatsapp_content_sid"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("nurture_steps_order_uq").on(t.sequenceId, t.stepOrder)],
);

export const nurtureEnrollments = pgTable(
  "nurture_enrollments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    sequenceId: uuid("sequence_id").notNull().references(() => nurtureSequences.id, { onDelete: "cascade" }),
    contactRoleId: uuid("contact_role_id").notNull().references(() => contactRoles.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
    /** 'active' | 'completed' | 'stopped' */
    status: text("status").notNull().default("active"),
    /** 'replied' | 'opted_out' | 'lead_closed' | 'manual' | 'sequence_paused' */
    stopReason: text("stop_reason"),
    nextStepOrder: integer("next_step_order").notNull().default(1),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    unsubscribeToken: text("unsubscribe_token").notNull().unique(),
    enrolledBy: uuid("enrolled_by").references(() => appUsers.id, { onDelete: "set null" }),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("nurture_enrollments_role_idx").on(t.contactRoleId)],
);

export const nurtureSends = pgTable(
  "nurture_sends",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    enrollmentId: uuid("enrollment_id").notNull().references(() => nurtureEnrollments.id, { onDelete: "cascade" }),
    stepId: uuid("step_id").references(() => nurtureSteps.id, { onDelete: "set null" }),
    stepOrder: integer("step_order").notNull(),
    channel: text("channel").notNull(),
    /** 'sending' | 'sent' | 'dry_run' | 'skipped' | 'failed' */
    status: text("status").notNull().default("sending"),
    reason: text("reason"),
    recipient: text("recipient"),
    body: text("body"),
    externalId: text("external_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("nurture_sends_step_uq").on(t.enrollmentId, t.stepOrder)],
);

export const leadSlaSettings = pgTable("lead_sla_settings", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  targetMinutes: integer("target_minutes").notNull().default(30),
  workingHoursOnly: boolean("working_hours_only").notNull().default(true),
  workStartMinute: integer("work_start_minute").notNull().default(540),
  workEndMinute: integer("work_end_minute").notNull().default(1080),
  alertsEnabled: boolean("alerts_enabled").notNull().default(true),
  updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const leadSlaAlerts = pgTable("lead_sla_alerts", {
  contactRoleId: uuid("contact_role_id").primaryKey().references(() => contactRoles.id, { onDelete: "cascade" }),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  alertedAt: timestamp("alerted_at", { withTimezone: true }).notNull().defaultNow(),
});

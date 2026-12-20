import { bigint, date, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { capitalCommitments, investors } from "./investor-capital";
import { projects } from "./projects";
import { organizations } from "./saas";

/** Migration 0214 — capital-raise targets, prospects (soft-circles), activity. */
export const capitalRaiseTargets = pgTable(
  "capital_raise_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    targetUsdMinor: bigint("target_usd_minor", { mode: "bigint" }).notNull(),
    targetCloseDate: date("target_close_date"),
    notes: text("notes"),
    updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("capital_raise_targets_org_project_key").on(t.organizationId, t.projectId)],
);

export const capitalRaiseProspects = pgTable(
  "capital_raise_prospects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "set null" }),
    prospectName: text("prospect_name").notNull(),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    amountUsdMinor: bigint("amount_usd_minor", { mode: "bigint" }).notNull(),
    probabilityPct: integer("probability_pct").notNull().default(25),
    /** contacted | interested | soft_circled | committed | declined */
    stage: text("stage").notNull().default("contacted"),
    expectedCloseDate: date("expected_close_date"),
    ownerUserId: uuid("owner_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    notes: text("notes"),
    commitmentId: uuid("commitment_id").references(() => capitalCommitments.id, { onDelete: "set null" }),
    convertedAt: timestamp("converted_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("capital_raise_prospects_project_idx").on(t.organizationId, t.projectId, t.stage)],
);

export const capitalRaiseActivity = pgTable(
  "capital_raise_activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    prospectId: uuid("prospect_id").notNull().references(() => capitalRaiseProspects.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    body: text("body"),
    actorUserId: uuid("actor_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("capital_raise_activity_prospect_idx").on(t.prospectId, t.createdAt)],
);

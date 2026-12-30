import { bigint, boolean, date, index, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { MoveReason, ScenarioConditions, ScenarioDraft, ScenarioEffect } from "@/features/price-autopilot/scenario";
import { appUsers } from "./identity";
import { villas } from "./projects";
import { organizations } from "./saas";

/** Price scenarios, the pricing assistant and competitor prices (migration 0270). */

const at = (name: string) => timestamp(name, { withTimezone: true });
const org = () => uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" });
const person = (name: string) => uuid(name).references(() => appUsers.id, { onDelete: "set null" });

export const pricingAutopilots = pgTable("pricing_autopilots", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  mode: text("mode").$type<"off" | "suggest" | "auto">().notNull().default("off"),
  maxChange: smallint("max_change").notNull().default(25),
  maxDaily: smallint("max_daily").notNull().default(10),
  aiApplies: boolean("ai_applies").notNull().default(false),
  aiEveryHours: smallint("ai_every_hours").notNull().default(6),
  instructions: text("instructions").notNull().default(""),
  lastRunAt: at("last_run_at"),
  lastRunNote: text("last_run_note"),
  lastAiAt: at("last_ai_at"),
  updatedBy: person("updated_by"),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const pricingScenarios = pgTable(
  "pricing_scenarios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    name: text("name").notNull(),
    isOn: boolean("is_on").notNull().default(true),
    villaIds: uuid("villa_ids").array(),
    conditions: jsonb("conditions").$type<ScenarioConditions>().notNull(),
    effect: jsonb("effect").$type<ScenarioEffect>().notNull(),
    source: text("source").$type<"person" | "ai">().notNull().default("person"),
    createdBy: person("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
    archivedAt: at("archived_at"),
  },
  (t) => [index("pricing_scenarios_org_idx").on(t.organizationId)],
);

export const villaPriceMoves = pgTable(
  "villa_price_moves",
  {
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    stayDate: date("stay_date").notNull(),
    organizationId: org(),
    state: text("state").$type<"live" | "idea" | "kept">().notNull(),
    percent: smallint("percent").notNull(),
    minStay: smallint("min_stay"),
    reasons: jsonb("reasons").$type<MoveReason[]>().notNull(),
    held: text("held").$type<"total" | "daily">(),
    ruleMinor: bigint("rule_minor", { mode: "bigint" }).notNull(),
    priceMinor: bigint("price_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    day: date("day").notNull(),
    dayStart: smallint("day_start").notNull(),
    sinceAt: at("since_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.villaId, t.stayDate] }), index("villa_price_moves_org_idx").on(t.organizationId, t.stayDate)],
);

export const pricingAutopilotLog = pgTable(
  "pricing_autopilot_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    kind: text("kind").$type<"nights" | "scenario" | "settings">().notNull(),
    summary: text("summary").notNull(),
    items: jsonb("items").$type<{ v: string; d: string; a: number; b: number }[]>().notNull().default([]),
    byAi: boolean("by_ai").notNull().default(false),
    actorUserId: person("actor_user_id"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("pricing_autopilot_log_org_idx").on(t.organizationId, t.createdAt)],
);

export const pricingAiNotes = pgTable(
  "pricing_ai_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    request: text("request"),
    summary: text("summary").notNull(),
    findings: jsonb("findings").$type<string[]>().notNull().default([]),
    createdBy: person("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("pricing_ai_notes_org_idx").on(t.organizationId, t.createdAt)],
);

export const pricingAiProposals = pgTable(
  "pricing_ai_proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    noteId: uuid("note_id").notNull().references(() => pricingAiNotes.id, { onDelete: "cascade" }),
    organizationId: org(),
    action: text("action").$type<"create" | "change" | "pause">().notNull(),
    scenarioId: uuid("scenario_id").references(() => pricingScenarios.id, { onDelete: "cascade" }),
    scenario: jsonb("scenario").$type<ScenarioDraft>(),
    before: jsonb("before").$type<ScenarioDraft & { isOn: boolean }>(),
    why: text("why").notNull(),
    status: text("status").$type<"open" | "applied" | "declined" | "undone" | "replaced">().notNull().default("open"),
    decidedBy: person("decided_by"),
    decidedAt: at("decided_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("pricing_ai_proposals_org_idx").on(t.organizationId, t.createdAt), index("pricing_ai_proposals_note_idx").on(t.noteId)],
);

export const pricingCompetitors = pgTable(
  "pricing_competitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    name: text("name").notNull(),
    url: text("url"),
    bedrooms: smallint("bedrooms"),
    listingId: text("listing_id"),
    villaIds: uuid("villa_ids").array(),
    checkedAt: at("checked_at"),
    checkError: text("check_error"),
    createdBy: person("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
    archivedAt: at("archived_at"),
  },
  (t) => [index("pricing_competitors_org_idx").on(t.organizationId)],
);

export const pricingCompetitorRates = pgTable(
  "pricing_competitor_rates",
  {
    competitorId: uuid("competitor_id").notNull().references(() => pricingCompetitors.id, { onDelete: "cascade" }),
    stayDate: date("stay_date").notNull(),
    organizationId: org(),
    priceMinor: bigint("price_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    source: text("source").$type<"typed" | "airroi">().notNull(),
    seenAt: at("seen_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.competitorId, t.stayDate] }), index("pricing_competitor_rates_org_idx").on(t.organizationId, t.stayDate)],
);

export type PricingAutopilot = typeof pricingAutopilots.$inferSelect;
export type PricingScenario = typeof pricingScenarios.$inferSelect;
export type PriceMove = typeof villaPriceMoves.$inferSelect;
export type PricingCompetitor = typeof pricingCompetitors.$inferSelect;

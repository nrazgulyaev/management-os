import { pgTable, uuid, text, jsonb, boolean, timestamp, index } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { projects } from "./projects";
import { appUsers } from "./identity";

/** Dev OS project feasibility models (migration 0210). */
export const feasibilityModels = pgTable(
  "feasibility_models",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    notes: text("notes"),
    inputs: jsonb("inputs").notNull(),
    scenarios: jsonb("scenarios").notNull(),
    prefillSources: jsonb("prefill_sources"),
    isBaseline: boolean("is_baseline").notNull().default(false),
    sharedSnapshot: jsonb("shared_snapshot"),
    sharedAt: timestamp("shared_at", { withTimezone: true }),
    sharedBy: uuid("shared_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    index("feasibility_models_org_idx").on(t.organizationId, t.updatedAt),
    index("feasibility_models_project_idx").on(t.projectId),
  ],
);

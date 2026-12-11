import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Stage 4 (0200) — Development → Management villa handover. */
export const villaHandovers = pgTable(
  "villa_handovers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceOrganizationId: uuid("source_organization_id").notNull(),
    sourceVillaId: uuid("source_villa_id").notNull(),
    targetOrganizationId: uuid("target_organization_id").notNull(),
    /** pending | accepted | declined | cancelled */
    status: text("status").notNull().default("pending"),
    payload: jsonb("payload").notNull(),
    note: text("note"),
    createdByAppUserId: uuid("created_by_app_user_id"),
    decidedByAppUserId: uuid("decided_by_app_user_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    targetProjectId: uuid("target_project_id"),
    targetVillaId: uuid("target_villa_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("villa_handovers_source_org_idx").on(t.sourceOrganizationId, t.createdAt),
    index("villa_handovers_target_org_idx").on(t.targetOrganizationId, t.status, t.createdAt),
  ],
);

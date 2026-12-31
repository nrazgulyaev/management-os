/** Identical villas sold as one type, like hotel rooms (migration 0315). */
import { index, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { projects, villas } from "./projects";
import { organizations } from "./saas";
import { villaPools } from "./villa-pools";

const org = () => uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" });
const at = (column: string) => timestamp(column, { withTimezone: true });

export const villaSalesTypes = pgTable(
  "villa_sales_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    /** Its villas are the pool's, with the pool's dates. Null = listed in `villaSalesTypeVillas`. */
    villaPoolId: uuid("villa_pool_id").references(() => villaPools.id, { onDelete: "restrict" }),
    /** Prices, listing card and photos of the type. */
    leadVillaId: uuid("lead_villa_id").notNull().references(() => villas.id, { onDelete: "restrict" }),
    /** This many days before arrival the villa stops changing by itself. */
    settleDays: smallint("settle_days").notNull().default(3),
    archivedAt: at("archived_at"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("villa_sales_types_org_idx").on(t.organizationId)],
);

export const villaSalesTypeVillas = pgTable(
  "villa_sales_type_villas",
  {
    villaId: uuid("villa_id").primaryKey().references(() => villas.id, { onDelete: "cascade" }),
    salesTypeId: uuid("sales_type_id").notNull().references(() => villaSalesTypes.id, { onDelete: "cascade" }),
    organizationId: org(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("villa_sales_type_villas_type_idx").on(t.salesTypeId)],
);

export type VillaSalesType = typeof villaSalesTypes.$inferSelect;

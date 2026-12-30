/** Rental pools: villas that share income and guest costs equally (migration 0290). */
import { bigint, date, index, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { projects, villas } from "./projects";
import { organizations } from "./saas";

const org = () => uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" });
const by = () => uuid("created_by").references(() => appUsers.id, { onDelete: "set null" });
const at = (column: string) => timestamp(column, { withTimezone: true });

export const villaPools = pgTable(
  "villa_pools",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    cleaningsPerWeek: numeric("cleanings_per_week", { precision: 4, scale: 1 }).notNull().default("2"),
    extraCleaningMinor: bigint("extra_cleaning_minor", { mode: "bigint" }),
    currency: text("currency").notNull().default("IDR"),
    archivedAt: at("archived_at"),
    createdBy: by(),
    createdAt: at("created_at").notNull().defaultNow(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [index("villa_pools_org_idx").on(t.organizationId)],
);

/** The database keeps a villa in one pool at a time (villa_pool_members_one_pool). */
export const villaPoolMembers = pgTable(
  "villa_pool_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: org(),
    poolId: uuid("pool_id").notNull().references(() => villaPools.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    fromDate: date("from_date").notNull(),
    /** The last day in the pool. */
    toDate: date("to_date"),
    createdBy: by(),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("villa_pool_members_pool_idx").on(t.poolId)],
);

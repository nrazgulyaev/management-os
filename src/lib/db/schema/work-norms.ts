import { sql } from "drizzle-orm";
import { date, index, pgTable, smallint, time, timestamp, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { organizations } from "./saas";

/** Migration 0325: how much one person does in a day, and when each person is off. */

export const orgWorkNorms = pgTable("org_work_norms", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  opens: time("opens").notNull().default("08:00"),
  closes: time("closes").notNull().default("16:00"),
  breakMinutes: smallint("break_minutes").notNull().default(60),
  walkMinutes: smallint("walk_minutes").notNull().default(10),
  driveMinutes: smallint("drive_minutes").notNull().default(25),
  checkoutMinutes: smallint("checkout_minutes").array().notNull().default(sql`'{90,120,180,240}'`),
  stayMinutes: smallint("stay_minutes").array().notNull().default(sql`'{45,60,90,120}'`),
  stayEveryDays: smallint("stay_every_days"),
  /** Migration 0326. */
  ownerStayEveryDays: smallint("owner_stay_every_days"),
  cleaningsPerDay: smallint("cleanings_per_day").notNull().default(4),
  poolPerDay: smallint("pool_per_day").notNull().default(4),
  gardenPerDay: smallint("garden_per_day").notNull().default(3),
  acPerDay: smallint("ac_per_day").notNull().default(3),
  updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const staffDaysOff = pgTable(
  "staff_days_off",
  {
    userId: uuid("user_id").primaryKey().references(() => appUsers.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    /** 0 = Sunday ... 6 = Saturday. */
    weekdays: smallint("weekdays").array().notNull().default(sql`'{}'`),
    awayFrom: date("away_from"),
    awayTo: date("away_to"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("staff_days_off_org_idx").on(t.organizationId)],
);

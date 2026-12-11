import { date, index, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { owners } from "./ownership";
import { appUsers } from "./identity";

/** Effective-dated owner commission (migration 0202). FRACTION in [0,1]. */
export const ownerCommissionRates = pgTable(
  "owner_commission_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id, { onDelete: "cascade" }),
    commissionPct: numeric("commission_pct", { precision: 6, scale: 4 }).notNull(),
    effectiveFrom: date("effective_from").notNull(),
    reason: text("reason"),
    createdByAppUserId: uuid("created_by_app_user_id").references(() => appUsers.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("owner_commission_rates_owner_date_key").on(t.ownerId, t.effectiveFrom),
    index("owner_commission_rates_lookup_idx").on(t.ownerId, t.effectiveFrom),
    index("owner_commission_rates_org_idx").on(t.organizationId),
  ],
);

export type OwnerCommissionRate = typeof ownerCommissionRates.$inferSelect;

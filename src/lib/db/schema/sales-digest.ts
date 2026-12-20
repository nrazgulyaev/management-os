/** Dev OS sales morning digest opt-in (migration 0220). */
import { pgTable, uuid, boolean, date, timestamp, primaryKey } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";

export const devSalesDigestPrefs = pgTable(
  "dev_sales_digest_prefs",
  {
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    /** Bali date (YYYY-MM-DD) of the last digest queued for this user. */
    lastSentOn: date("last_sent_on"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);

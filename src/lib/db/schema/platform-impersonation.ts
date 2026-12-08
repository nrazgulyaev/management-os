import { pgTable, uuid, text, timestamp, index } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { organizations } from "./saas";

/**
 * Stage 10.7 Phase 4 #6 — server-side record of every "view as customer"
 * session (migration 0197). The signed cookie only POINTS at a row here;
 * the row is what makes a session revocable and auditable.
 */
export const platformImpersonationSessions = pgTable(
  "platform_impersonation_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    /** The TARGET (impersonated) organization. */
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** 'admin' (PLATFORM_ADMIN_EMAILS) | 'support' (PLATFORM_SUPPORT_EMAILS). */
    tier: text("tier").notNull().default("admin"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedReason: text("ended_reason"),
  },
  (t) => ({
    adminIdx: index("platform_impersonation_sessions_admin_idx").on(t.adminUserId, t.startedAt),
    orgIdx: index("platform_impersonation_sessions_org_idx").on(t.organizationId, t.startedAt),
  }),
);

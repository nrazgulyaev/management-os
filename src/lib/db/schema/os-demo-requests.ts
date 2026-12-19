import { pgTable, uuid, text, timestamp, jsonb, index } from "drizzle-orm/pg-core";

/**
 * os.arconique.com "Book a demo" / contact requests (migration 0205).
 * Platform-level sales leads for Arconique OS — not tenant data, so there
 * is no organization_id. Written by POST /api/os/demo-request; read by
 * super-admins on /platform/demo-requests.
 */
export const osDemoRequests = pgTable(
  "os_demo_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 'demo' | 'contact' */
    kind: text("kind").notNull().default("demo"),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    company: text("company"),
    phone: text("phone"),
    country: text("country"),
    /** 'management' | 'development' | 'bundle' | 'not_sure' */
    product: text("product"),
    portfolioSize: text("portfolio_size"),
    preferredTime: text("preferred_time"),
    message: text("message"),
    sourcePath: text("source_path"),
    utm: jsonb("utm"),
    /** 'new' | 'contacted' | 'scheduled' | 'closed' */
    status: text("status").notNull().default("new"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    createdIdx: index("os_demo_requests_created_idx").on(t.createdAt),
    statusIdx: index("os_demo_requests_status_idx").on(t.status, t.createdAt),
  }),
);

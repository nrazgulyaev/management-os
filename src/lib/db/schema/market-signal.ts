import { date, index, jsonb, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

/**
 * Benchmark #14 — external rental-demand signal per Bali area (Market Map
 * public MCP). GLOBAL table: not tenant data, so no organization_id. Rows are
 * read only through lib/market-signal/server, which scopes the PROJECT side
 * by org. metric='_raw' carries the capped raw payload (jsonb).
 */
export const marketSignalSnapshots = pgTable(
  "market_signal_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    area: text("area").notNull(),
    metric: text("metric").notNull(),
    value: numeric("value"),
    raw: jsonb("raw"),
    fetchedOn: date("fetched_on").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("market_signal_snapshots_uniq").on(t.source, t.area, t.metric, t.fetchedOn),
    index("market_signal_snapshots_area_idx").on(t.source, t.area, t.fetchedOn),
  ],
);

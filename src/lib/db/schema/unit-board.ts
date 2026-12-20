import { bigint, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./saas";
import { appUsers } from "./identity";
import { villas } from "./projects";

/** Dev OS unit board: release status + holds (migration 0207). No row = released, no hold. */
export const unitSalesControls = pgTable(
  "unit_sales_controls",
  {
    villaId: uuid("villa_id")
      .primaryKey()
      .references(() => villas.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** 'released' | 'not_released' */
    releaseStatus: text("release_status").notNull().default("released"),
    holdUntil: timestamp("hold_until", { withTimezone: true }),
    holdNote: text("hold_note"),
    heldBy: uuid("held_by").references(() => appUsers.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("unit_sales_controls_org_idx").on(t.organizationId)],
);

/** Shareable offer link for one unit (migration 0207). */
export const salesOffers = pgTable(
  "sales_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id")
      .notNull()
      .references(() => villas.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    priceUsdMinor: bigint("price_usd_minor", { mode: "bigint" }).notNull(),
    schemeIds: uuid("scheme_ids").array().notNull().default([]),
    buyerName: text("buyer_name"),
    note: text("note"),
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    viewCount: integer("view_count").notNull().default(0),
    firstViewedAt: timestamp("first_viewed_at", { withTimezone: true }),
    lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
  },
  (t) => [
    index("sales_offers_org_idx").on(t.organizationId, t.createdAt),
    index("sales_offers_villa_idx").on(t.villaId),
  ],
);

import { bigint, boolean, date, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { appUsers } from "./identity";
import { villas } from "./projects";
import { organizations } from "./saas";

/** Migration 0255: the company's booking site, coupons and personal offers. */

export const orgBookingSites = pgTable("org_booking_sites", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  intro: jsonb("intro").$type<Partial<Record<"en" | "ru" | "id", string>>>().notNull().default({}),
  defaultLanguage: text("default_language").notNull().default("en"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  contactWhatsapp: text("contact_whatsapp"),
  indexing: boolean("indexing").notNull().default(false),
  villaIds: uuid("villa_ids").array().notNull().default([]),
  /** Migration 0259. Days before check-in by which the rest is due; null = agreed with the team. */
  balanceDueDays: integer("balance_due_days"),
  updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bookingCoupons = pgTable(
  "booking_coupons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    /** percent | fixed */
    kind: text("kind").notNull(),
    percent: integer("percent"),
    amountMinor: bigint("amount_minor", { mode: "bigint" }),
    currency: text("currency"),
    validFrom: date("valid_from"),
    validUntil: date("valid_until"),
    stayFrom: date("stay_from"),
    stayTo: date("stay_to"),
    minNights: integer("min_nights").notNull().default(1),
    /** Empty = every villa on the site. */
    villaIds: uuid("villa_ids").array().notNull().default([]),
    maxUses: integer("max_uses"),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("booking_coupons_organization_id_code_key").on(t.organizationId, t.code)],
);

export const bookingOffers = pgTable(
  "booking_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    checkIn: date("check_in").notNull(),
    checkOut: date("check_out").notNull(),
    priceMinor: bigint("price_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    expiresOn: date("expires_on").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("booking_offers_org_idx").on(t.organizationId, t.createdAt)],
);

export type OrgBookingSite = typeof orgBookingSites.$inferSelect;
export type BookingCoupon = typeof bookingCoupons.$inferSelect;
export type BookingOffer = typeof bookingOffers.$inferSelect;

import { boolean, date, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { villas } from "./projects";
import { organizations } from "./saas";

/** Migration 0258: a group chooses a villa together on the booking site. */

export const bookingTrips = pgTable(
  "booking_trips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    title: text("title").notNull(),
    checkIn: date("check_in"),
    checkOut: date("check_out"),
    guests: integer("guests").notNull().default(2),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Moves on every change, so open pages know when to reload. */
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("booking_trips_org_idx").on(t.organizationId), index("booking_trips_expires_idx").on(t.expiresAt)],
);

export const bookingTripMembers = pgTable(
  "booking_trip_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tripId: uuid("trip_id").notNull().references(() => bookingTrips.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    secretHash: text("secret_hash").notNull(),
    isOwner: boolean("is_owner").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("booking_trip_members_trip_idx").on(t.tripId)],
);

export const bookingTripVillas = pgTable(
  "booking_trip_villas",
  {
    tripId: uuid("trip_id").notNull().references(() => bookingTrips.id, { onDelete: "cascade" }),
    villaId: uuid("villa_id").notNull().references(() => villas.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by").references(() => bookingTripMembers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.villaId] })],
);

export const bookingTripLikes = pgTable(
  "booking_trip_likes",
  {
    tripId: uuid("trip_id").notNull(),
    villaId: uuid("villa_id").notNull(),
    memberId: uuid("member_id").notNull().references(() => bookingTripMembers.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.tripId, t.villaId, t.memberId] }),
    foreignKey({ columns: [t.tripId, t.villaId], foreignColumns: [bookingTripVillas.tripId, bookingTripVillas.villaId] }).onDelete("cascade"),
  ],
);

export const bookingTripComments = pgTable(
  "booking_trip_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tripId: uuid("trip_id").notNull().references(() => bookingTrips.id, { onDelete: "cascade" }),
    /** Null = about the trip as a whole. */
    villaId: uuid("villa_id"),
    memberId: uuid("member_id").notNull().references(() => bookingTripMembers.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("booking_trip_comments_trip_idx").on(t.tripId, t.createdAt),
    foreignKey({ columns: [t.tripId, t.villaId], foreignColumns: [bookingTripVillas.tripId, bookingTripVillas.villaId] }).onDelete("cascade"),
  ],
);

export type BookingTrip = typeof bookingTrips.$inferSelect;
export type BookingTripMember = typeof bookingTripMembers.$inferSelect;

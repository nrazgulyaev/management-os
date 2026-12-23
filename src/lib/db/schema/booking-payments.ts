import { bigint, index, integer, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { bookings } from "./bookings";
import { appUsers } from "./identity";
import { paymentIntents } from "./payment-processors";
import { directBookingDeposits } from "./payments";
import { organizations } from "./saas";

/** Migration 0254: how guests pay for direct bookings, and refunds. */

export const orgBookingPayments = pgTable("org_booking_payments", {
  organizationId: uuid("organization_id").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  /** full | deposit */
  chargeMode: text("charge_mode").notNull().default("full"),
  depositPercent: integer("deposit_percent").notNull().default(30),
  paymentWindowMinutes: integer("payment_window_minutes").notNull().default(60),
  /** Rupiah for one dollar typed by the company; null = the daily rate. */
  usdToIdr: numeric("usd_to_idr", { precision: 14, scale: 4 }),
  updatedBy: uuid("updated_by").references(() => appUsers.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const paymentRefunds = pgTable(
  "payment_refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    depositId: uuid("deposit_id").notNull().references(() => directBookingDeposits.id, { onDelete: "restrict" }),
    paymentIntentId: uuid("payment_intent_id").references(() => paymentIntents.id, { onDelete: "set null" }),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: text("currency").notNull(),
    chargeAmountMinor: bigint("charge_amount_minor", { mode: "bigint" }).notNull(),
    chargeCurrency: text("charge_currency").notNull(),
    /** provider | manual */
    method: text("method").notNull(),
    /** sending | processing | by_hand | succeeded | failed */
    status: text("status").notNull(),
    externalRefundId: text("external_refund_id"),
    reason: text("reason").notNull(),
    error: text("error"),
    proofNote: text("proof_note"),
    requestedBy: uuid("requested_by").references(() => appUsers.id, { onDelete: "set null" }),
    completedBy: uuid("completed_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("payment_refunds_org_idx").on(t.organizationId, t.createdAt),
    index("payment_refunds_deposit_idx").on(t.depositId),
  ],
);

export type OrgBookingPayments = typeof orgBookingPayments.$inferSelect;
export type PaymentRefund = typeof paymentRefunds.$inferSelect;

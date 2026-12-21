/**
 * OWNER: DEVELOPMENT OS — Warehouse inventory valuation ledger (wave 11, migration 0243).
 * Derived, rebuildable weighted-average-cost ledger over dev_os_inventory_movements.
 * Money = USD minor units. No FKs to the movement tables on purpose: the ledger is replaced
 * wholesale per item on every revalue, and must never block or cascade into stock tables.
 */
import {
  pgTable,
  uuid,
  text,
  timestamp,
  date,
  bigint,
  numeric,
  integer,
  boolean,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organizations } from "./saas";

export const devOsInventoryValuationLedger = pgTable(
  "dev_os_inventory_valuation_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    movementId: uuid("movement_id").notNull(),
    /** 'out' debits the from-location, 'in' credits the to-location. */
    leg: text("leg").notNull(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    movementDate: date("movement_date").notNull(),
    movementType: text("movement_type").notNull(),
    projectId: uuid("project_id"),
    seq: integer("seq").notNull(),
    qtyDelta: numeric("qty_delta", { precision: 14, scale: 4 }).notNull(),
    costMinor: bigint("cost_minor", { mode: "bigint" }).notNull(),
    qtyAfter: numeric("qty_after", { precision: 14, scale: 4 }).notNull(),
    valueAfterMinor: bigint("value_after_minor", { mode: "bigint" }).notNull(),
    costSource: text("cost_source").notNull(),
    negativeStock: boolean("negative_stock").notNull().default(false),
    unpriced: boolean("unpriced").notNull().default(false),
    currency: text("currency").notNull().default("USD"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("dev_os_inv_val_ledger_movement_leg_uidx").on(t.movementId, t.leg),
    index("dev_os_inv_val_ledger_item_idx").on(t.organizationId, t.itemId, t.locationId, t.seq),
    index("dev_os_inv_val_ledger_date_idx").on(t.organizationId, t.movementDate),
    index("dev_os_inv_val_ledger_project_idx").on(t.organizationId, t.projectId),
  ],
);

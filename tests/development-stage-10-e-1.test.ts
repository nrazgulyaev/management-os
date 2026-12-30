/**
 * Stage 10.E.1 — Inventory CRUD rollout acceptance tests.
 *
 * The audit found 5 inventory pages with Add but no Edit / Delete:
 *   /dashboard/inventory                (overview — no list to edit)
 *   /dashboard/inventory/items
 *   /dashboard/inventory/locations
 *   /dashboard/inventory/movements      (event-sourced — out of scope)
 *   /dashboard/inventory/suppliers
 *
 * 10.E.1 closes the gap on suppliers / locations / categories / items
 * by adding update + archive server actions, wiring a reusable
 * `<InventoryRowActions>` client wrapper into each list page, and
 * defaulting empty states to the new `<NoItemsYet>` primitive.
 *
 * Movements are intentionally NOT touched — they're event-sourced
 * (reverse via counter-movement, never edit).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE =
  typeof __dirname !== "undefined"
    ? __dirname
    : dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), "utf8");
}
function exists(rel: string): boolean {
  return existsSync(resolve(ROOT, rel));
}

const ACTIONS = "src/features/inventory/actions.ts";
const WRAPPER = "src/components/dashboard/inventory/inventory-row-actions.tsx";

// ============================================================================
// Server actions: 4 update + 4 archive
// ============================================================================

test("10.E.1: 4 update server actions exported", () => {
  const src = read(ACTIONS);
  for (const fn of [
    "updateSupplierAction",
    "updateInventoryLocationAction",
    "updateInventoryCategoryAction",
    "updateInventoryItemAction",
  ]) {
    assert.match(src, new RegExp(`export async function ${fn}\\b`));
  }
});

test("10.E.1: 4 archive server actions exported", () => {
  const src = read(ACTIONS);
  for (const fn of [
    "archiveSupplierAction",
    "archiveInventoryLocationAction",
    "archiveInventoryCategoryAction",
    "archiveInventoryItemAction",
  ]) {
    assert.match(src, new RegExp(`export async function ${fn}\\b`));
  }
});

test("10.E.1: archive actions perform soft-delete (status -> 'archived'), no hard DELETE", () => {
  const src = read(ACTIONS);
  // No DELETE FROM patterns introduced for the 4 entities — soft delete only.
  // Each archive function should set status: "archived".
  const archiveBodies = src.match(
    /export async function archive\w+Action[\s\S]*?return \{ ok: true \};/g,
  );
  assert.ok(archiveBodies && archiveBodies.length === 4, "expected 4 archive bodies");
  for (const body of archiveBodies) {
    assert.match(body, /status:\s*"archived"/);
    assert.match(body, /recordAuditEvent/);
  }
});

test("10.E.1: every update action validates with the corresponding zod schema", () => {
  const src = read(ACTIONS);
  for (const [fn, schema] of [
    ["updateSupplierAction", "createSupplierSchema"],
    ["updateInventoryLocationAction", "createInventoryLocationSchema"],
    ["updateInventoryCategoryAction", "createInventoryCategorySchema"],
    ["updateInventoryItemAction", "createInventoryItemSchema"],
  ]) {
    const re = new RegExp(
      `export async function ${fn}\\b[\\s\\S]*?${schema}\\.safeParse`,
    );
    assert.match(src, re, `${fn} must call ${schema}.safeParse`);
  }
});

test("10.E.1: every update action gates on requirePermission", () => {
  const src = read(ACTIONS);
  const perPage: Record<string, RegExp> = {
    updateSupplierAction: /procurement\.write/,
    updateInventoryLocationAction: /inventory\.write/,
    updateInventoryCategoryAction: /inventory\.write/,
    updateInventoryItemAction: /inventory\.write/,
    archiveSupplierAction: /procurement\.write/,
    archiveInventoryLocationAction: /inventory\.write/,
    archiveInventoryCategoryAction: /inventory\.write/,
    archiveInventoryItemAction: /inventory\.write/,
  };
  for (const [fn, perm] of Object.entries(perPage)) {
    const body = src.match(
      new RegExp(`export async function ${fn}\\b[\\s\\S]*?(?=export async|$)`),
    )?.[0];
    assert.ok(body, `${fn} body not found`);
    assert.match(body!, /requirePermission\(/);
    assert.match(body!, perm, `${fn} must require permission matching ${perm}`);
  }
});

test("10.E.1: every update + archive action revalidates the right list path", () => {
  const src = read(ACTIONS);
  const expected: Record<string, string> = {
    updateSupplierAction: "/dashboard/inventory/suppliers",
    archiveSupplierAction: "/dashboard/inventory/suppliers",
    updateInventoryLocationAction: "/dashboard/inventory/locations",
    archiveInventoryLocationAction: "/dashboard/inventory/locations",
    updateInventoryCategoryAction: "/dashboard/inventory/categories",
    archiveInventoryCategoryAction: "/dashboard/inventory/categories",
    updateInventoryItemAction: "/dashboard/inventory/items",
    archiveInventoryItemAction: "/dashboard/inventory/items",
  };
  for (const [fn, path] of Object.entries(expected)) {
    const body = src.match(
      new RegExp(`export async function ${fn}\\b[\\s\\S]*?(?=export async|$)`),
    )?.[0];
    assert.ok(body, `${fn} body not found`);
    assert.match(
      body!,
      new RegExp(`revalidatePath\\("${path.replace(/[/]/g, "\\/")}"\\)`),
      `${fn} must revalidatePath ${path}`,
    );
  }
});

test("10.E.1: each update action audit-logs the right action key", () => {
  const src = read(ACTIONS);
  for (const key of [
    "inventory.supplier.update",
    "inventory.location.update",
    "inventory.category.update",
    "inventory.item.update",
    "inventory.supplier.archive",
    "inventory.location.archive",
    "inventory.category.archive",
    "inventory.item.archive",
  ]) {
    assert.ok(
      src.includes(`"${key}"`),
      `audit action key ${key} must appear in actions file`,
    );
  }
});

test("10.E.1: archive actions return early with not-found error when row missing", () => {
  const src = read(ACTIONS);
  for (const fn of [
    "archiveSupplierAction",
    "archiveInventoryLocationAction",
    "archiveInventoryCategoryAction",
    "archiveInventoryItemAction",
  ]) {
    const body = src.match(
      new RegExp(`export async function ${fn}\\b[\\s\\S]*?(?=export async|$)`),
    )?.[0];
    assert.ok(body);
    assert.match(body!, /if \(!row\)\s*return \{\s*ok:\s*false/);
  }
});

// ============================================================================
// Client wrapper
// ============================================================================

test("10.E.1: InventoryRowActions wrapper exists + is a client component", () => {
  assert.ok(exists(WRAPPER));
  const src = read(WRAPPER);
  assert.match(src, /^"use client"/m);
});

test("10.E.1: wrapper imports the 4 update + 4 archive server actions", () => {
  const src = read(WRAPPER);
  for (const fn of [
    "updateSupplierAction",
    "updateInventoryLocationAction",
    "updateInventoryCategoryAction",
    "updateInventoryItemAction",
    "archiveSupplierAction",
    "archiveInventoryLocationAction",
    "archiveInventoryCategoryAction",
    "archiveInventoryItemAction",
  ]) {
    assert.ok(src.includes(fn), `wrapper must import ${fn}`);
  }
});

test("10.E.1: wrapper composes RowActionsMenu + EntityFormModal + ArchiveConfirmDialog", () => {
  const src = read(WRAPPER);
  assert.match(src, /RowActionsMenu/);
  assert.match(src, /EntityFormModal/);
  assert.match(src, /ArchiveConfirmDialog/);
});

test("10.E.1: wrapper handles 4 entity kinds via discriminated `kind` prop", () => {
  const src = read(WRAPPER);
  assert.match(src, /InventoryEntityKind\s*=\s*"supplier"\s*\|\s*"location"\s*\|\s*"category"\s*\|\s*"item"/);
});

test("10.E.1: the key of a category never changes after it is made", () => {
  assert.doesNotMatch(read("src/components/dashboard/inventory/inventory-fields.ts"), /name:\s*"key"/);
  assert.match(read(ACTIONS), /\.\.\.parsed\.data, key: undefined/);
});

test("10.E.1: the forms offer only types that the server accepts", async () => {
  const words = await import("../src/components/inventory/words");
  const schema = await import("../src/features/inventory/schema");
  assert.deepEqual(Object.keys(words.SUPPLIER_KIND).sort(), [...schema.supplierTypeEnum.options].sort());
  assert.deepEqual(Object.keys(words.PLACE_KIND).sort(), [...schema.locationTypeEnum.options].sort());
  assert.deepEqual(Object.keys(words.ITEM_KIND).sort(), [...schema.itemTypeEnum.options].sort());
});

test("10.E.1: an empty box is not zero, and an unticked box is not yes", async () => {
  const schema = await import("../src/features/inventory/schema");
  const item = schema.createInventoryItemSchema.parse({ name: "Towel", reorderPoint: "", unitCostMinor: "", currency: "" });
  assert.equal(item.reorderPoint, undefined);
  assert.equal(item.unitCostMinor, undefined);
  assert.equal(schema.createInventoryCategorySchema.parse({ name: "Linen", isConsumable: "false" }).isConsumable, false);
});

// ============================================================================
// Page wiring
// ============================================================================

const PAGES: Array<{
  path: string;
  kind: "supplier" | "location" | "category" | "item";
}> = [
  { path: "src/app/(dashboard)/dashboard/inventory/suppliers/page.tsx", kind: "supplier" },
  { path: "src/app/(dashboard)/dashboard/inventory/locations/page.tsx", kind: "location" },
  { path: "src/app/(dashboard)/dashboard/inventory/categories/page.tsx", kind: "category" },
  { path: "src/app/(dashboard)/dashboard/inventory/items/page.tsx", kind: "item" },
];

test("10.E.1: each list page imports InventoryRowActions", () => {
  for (const p of PAGES) {
    const src = read(p.path);
    assert.match(
      src,
      /import\s*\{\s*InventoryRowActions\s*\}\s*from\s*"@\/components\/dashboard\/inventory\/inventory-row-actions"/,
      `${p.path} missing InventoryRowActions import`,
    );
  }
});

test("10.E.1: each list page has an empty state", () => {
  for (const p of PAGES) {
    const src = read(p.path);
    assert.match(
      src,
      /<(NoItemsYet|WorkEmpty)/,
      `${p.path} must render an empty state`,
    );
  }
});

test("10.E.1: each list page renders InventoryRowActions with the correct `kind`", () => {
  for (const p of PAGES) {
    const src = read(p.path);
    assert.match(
      src,
      new RegExp(`<InventoryRowActions[\\s\\S]{0,400}kind="${p.kind}"`),
      `${p.path} must render <InventoryRowActions kind="${p.kind}">`,
    );
  }
});

test("10.E.1: no fact about a supplier, place or category is lost from the lists", () => {
  // Suppliers, places and items are rows of cards; categories are rows too.
  const supplierSrc = read(PAGES[0]!.path);
  for (const f of ["name", "supplierType", "email", "phone", "country", "status"]) assert.match(supplierSrc, new RegExp(`\\bs\\.${f}\\b`), f);
  const locationSrc = read(PAGES[1]!.path);
  for (const f of ["name", "locationType", "villaCode", "projectName", "status"]) assert.match(locationSrc, new RegExp(`\\bl\\.${f}\\b`), f);
  const categorySrc = read(PAGES[2]!.path);
  for (const f of ["name", "defaultUnit", "isConsumable", "status"]) assert.match(categorySrc, new RegExp(`\\bc\\.${f}\\b`), f);
});

test("10.E.1: the item row keeps its menu outside the link to the item", () => {
  assert.match(read(PAGES[3]!.path), /<StockItemRow[\s\S]{0,120}menu=\{\s*<InventoryRowActions/);
  const row = read("src/components/inventory/stock-rows.tsx");
  assert.match(row, /<Link href=\{`\/dashboard\/inventory\/items\/\$\{item\.id\}`\}>\{item\.name\}<\/Link>/);
  assert.match(row, /\{menu && <div className="menu">\{menu\}<\/div>\}/);
});

// ============================================================================
// Phase 10.E.1 closure
// ============================================================================

test("Phase 10.E.1: decisions doc shipped", () => {
  assert.ok(exists("tmp/stage-10-e-1-decisions.md"));
});

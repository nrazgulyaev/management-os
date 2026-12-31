import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("setup pages reachable from the Management nav", () => {
  const nav = read("src/config/navigation/management.ts");
  for (const href of [
    "/dashboard/setup",
    "/dashboard/finance/periods",
    "/dashboard/finance/statement-settings",
    "/dashboard/finance/expenses",
    "/dashboard/finance/payouts",
    "/dashboard/operations/turnover-policy",
    "/dashboard/operations/checklists",
  ]) {
    assert.match(nav, new RegExp(`href: "${href}"`), href);
    assert.ok(existsSync(new URL(`../src/app/(dashboard)${href}/page.tsx`, import.meta.url)), `${href} page exists`);
  }
});

test("rate plan forms take major units; server converts ×100", () => {
  for (const f of ["create-rate-plan-form", "edit-rate-plan-form", "create-season-form", "upsert-override-form"]) {
    const src = read(`src/components/pricing/${f}.tsx`);
    assert.doesNotMatch(src, /name="\w*Minor"/, f);
    assert.doesNotMatch(src, /label="[^"]*minor/i, f);
  }
  const actions = read("src/features/pricing/actions.ts");
  assert.match(actions, /Math\.round\(Number\(major\) \* 100\)/);
  assert.match(actions, /moneyToMinor\(raw, "baseNightlyRate", "baseNightlyRateMinor"\)/);
});

test("shares cannot exceed 100% on create or update", () => {
  const src = read("src/features/shares/actions.ts");
  assert.equal((src.match(/overlappingActiveTotal\(/g) ?? []).length, 2);
  // A new owner is weighed against the others inside the transaction that locks the villa.
  assert.match(src, /held \+ percent > 100\.0001/);
  assert.match(src, /for update of v/);
  assert.match(src, /total \+ Number\(d\.sharePercent\) > 100\.0001/);
  assert.match(src, /eq\(ownershipShares\.organizationId, organizationId\)/);
});

test("manual bookings run the same automation as calendar bookings", () => {
  const src = read("src/features/bookings/actions.ts");
  assert.match(src, /AUTOMATION_STATUSES = new Set\(\["confirmed", "checked_in"\]\)/);
  assert.equal((src.match(/runAutomationSafely\(/g) ?? []).length, 3);
  assert.match(read("src/features/bookings/by-type-actions.ts"), /runBookingAutomationForBooking\(id\)/);
});

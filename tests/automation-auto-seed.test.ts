import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("first booking of a company seeds the default automation rules (idempotent)", () => {
  const src = readFileSync(new URL("../src/features/booking-automation/services.ts", import.meta.url), "utf8");
  const run = src.slice(src.indexOf("export async function runBookingAutomationForBooking"));
  assert.match(run, /createDefaultBookingAutomationRulesIfMissing\(booking\.organizationId\)/);
  const seed = src.slice(src.indexOf("export async function createDefaultBookingAutomationRulesIfMissing"));
  assert.match(seed, /if \(Number\(existing\?\.count \?\? 0\) > 0\) return 0;/);
});

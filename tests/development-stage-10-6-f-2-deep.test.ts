/**
 * Stage 10.6 / Phase 10.6.F.2.deep — Risk-feed multi-axis filters.
 *
 * Operator-flagged gap from earlier ops review: risk feed had only
 * status filtering. With ~7 risk types × 4 severities × 4 statuses,
 * triage requires slicing by severity and type. This sub-phase wires
 * a 3-axis filter (status × severity × type) using the FilterPills
 * primitive from 10.6.C.2.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const PAGE = "src/app/(dashboard)/dashboard/maintenance-intelligence/risks/page.tsx";
const SERVICE = "src/features/maintenance-intelligence/services.ts";

// ============================================================================
// Service layer — listMaintenanceRiskEvents accepts riskType filter
// ============================================================================

test("10.6.F.2.deep — listMaintenanceRiskEvents accepts riskType filter", () => {
  const src = read(SERVICE);
  assert.match(src, /riskType\?: string;/);
  assert.match(
    src,
    /if \(opts\?\.riskType\)\s*filters\.push\(eq\(maintenanceRiskEvents\.riskType, opts\.riskType\)\)/,
  );
});

// ============================================================================
// Page: new warnings, the ones somebody works on, and the solved ones
// ============================================================================

test("10.6.F.2.deep — warnings page shows open and acknowledged warnings apart", () => {
  const src = read(PAGE);
  assert.match(src, /status: \["open", "acknowledged"\]/);
  assert.match(src, /e\.status === "open"\)/);
  assert.match(src, /e\.status === "acknowledged"\)/);
});

test("10.6.F.2.deep — every risk type of the scanner has its words on one of the two pages", () => {
  const words = read("src/components/maintenance-intelligence/words.ts") + read("src/features/utilities/words.ts");
  for (const type of [
    "overdue_maintenance",
    "utility_low_balance",
    "utility_critical_balance",
    "no_recent_reading",
    "repeated_ticket",
    "upcoming_guest_conflict",
    "arrival_not_ready",
  ]) {
    assert.match(words, new RegExp(`${type}: \\{ label:`));
  }
});

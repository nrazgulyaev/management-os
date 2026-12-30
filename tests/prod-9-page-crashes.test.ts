/**
 * PROD-9 (Stage 10.7 audit) — two Dev OS pages crashed:
 *   · /reports/cashflow-waterfall — monthly_projections stored double-encoded
 *     (a JSON string holding the array) → `proj.reduce` threw.
 *   · /platform/usage — threw AuthorizationError for non-platform-admins; the
 *     whole Dev OS "Platform" section duplicated Platform OS.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { asJsonArray } from "../src/lib/json/as-json-array";

const read = (p: string) => readFileSync(p, "utf8");
const DEV = "src/app/(development-app)/development-os/platform";

test("asJsonArray accepts an array or a double-encoded one, else []", () => {
  assert.deepEqual(asJsonArray([1, 2]), [1, 2]);
  assert.deepEqual(asJsonArray('[{"inflow":5}]'), [{ inflow: 5 }]);
  assert.deepEqual(asJsonArray('{"a":1}'), []);
  assert.deepEqual(asJsonArray("not json"), []);
  assert.deepEqual(asJsonArray(null), []);
  assert.deepEqual(asJsonArray(undefined), []);
});

test("cashflow waterfall reads projections through asJsonArray", () => {
  const s = read("src/app/(development-app)/development-os/reports/cashflow-waterfall/page.tsx");
  assert.match(s, /asJsonArray<[^>]+>\(\s*rowsOf<\{ projections: unknown \}>\(row\)\[0\]\?\.projections/);
});

test("migration 0189 unwraps only string values whose text is a JSON object/array", () => {
  const s = read("drizzle/0189_unwrap_double_encoded_jsonb.sql");
  assert.match(s, /data_type = 'jsonb'/);
  assert.match(s, /jsonb_typeof\(%I\) = ''string''/);
  assert.match(s, /left\(%I #>> ''\{\}'', 1\) IN \(''\['', ''\{''\)/);
  assert.match(s, /IS JSON/);
});

test("duplicated Dev OS platform pages redirect to Platform OS", () => {
  const cfg = read("next.config.mjs");
  assert.match(cfg, /source: "\/development-os\/platform", destination: "\/platform"/);
  assert.match(cfg, /source: "\/development-os\/platform\/usage", destination: "\/platform\/usage"/);
  assert.match(cfg, /source: "\/development-os\/platform\/organizations", destination: "\/platform\/organizations"/);
  assert.match(read(`${DEV}/organizations/[code]/page.tsx`), /redirect\(`\/platform\/\$\{encodeURIComponent\(code\)\}`\)/);
});

test("branding stays, gated to platform admins and lives in the Subscription console", () => {
  assert.match(read("src/app/(platform-app)/platform/branding/page.tsx"), /if \(!isPlatformAdmin\) redirect\("\/platform"\)/);
  assert.match(read("src/components/layout/platform-sidebar.tsx"), /"\/platform\/branding"/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// topHotLeads come from the `leads` table; /development-os/sales/[id] looks up
// contact_roles, so linking a leads.id there always 404'd. Link by lead code.
test("sales cabinet hot-lead links go to the lead page by code", () => {
  const page = readFileSync(
    "src/app/(development-app)/development-os/cabinets/sales-manager/page.tsx",
    "utf8",
  );
  assert.doesNotMatch(page, /\/development-os\/sales\/\$\{l\.id\}/);
  assert.match(page, /\/development-os\/marketing\/leads\/\$\{encodeURIComponent\(l\.leadCode\)\}/);
});

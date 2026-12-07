/**
 * PROD-4 — guest-service create/edit rejected its own defaults ("Invalid uuid").
 * PROD-5 — Calendar event → "Create booking" crashed on the second event of a
 *          feed (16-char uid prefix + UNIQUE booking_code).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formDataToInput, upsertServiceSchema } from "../src/features/guest-services/schema";
import {
  externalBookingCode,
  isUniqueViolation,
} from "../src/features/integrations/calendar-sync/external-booking-code";

const read = (p: string) => readFileSync(p, "utf8");

function serviceForm(over: Record<string, string> = {}) {
  const fd = new FormData();
  const base: Record<string, string> = {
    categoryId: "", // "Uncategorized"
    projectId: "", // "Global"
    villaId: "", // "All villas"
    serviceKey: "airport_transfer",
    name: "Airport transfer",
    shortDescription: "",
    imageUrl: "",
    serviceType: "transfer",
    pricingModel: "fixed",
    basePriceMinor: "500000",
    internalCostMinor: "",
    currency: "IDR",
    minQuantity: "1",
    maxQuantity: "",
    leadTimeHours: "",
    status: "active",
    sortOrder: "0",
    ...over,
  };
  for (const [k, v] of Object.entries(base)) fd.append(k, v);
  return fd;
}

test("PROD-4: the New-service form with its defaults parses", () => {
  const r = upsertServiceSchema.safeParse(formDataToInput(serviceForm()));
  assert.ok(r.success, r.success ? "" : JSON.stringify(r.error.issues));
  assert.equal(r.data.categoryId, null);
  assert.equal(r.data.projectId, null);
  assert.equal(r.data.villaId, null);
  assert.equal(r.data.maxQuantity ?? null, null);
});

test("PROD-4: a real uuid is kept; a malformed one is still rejected", () => {
  const id = "1eda0002-0000-0000-0000-000000000003";
  const ok = upsertServiceSchema.safeParse(formDataToInput(serviceForm({ villaId: id })));
  assert.ok(ok.success);
  assert.equal(ok.data.villaId, id);
  const bad = upsertServiceSchema.safeParse(formDataToInput(serviceForm({ villaId: "nope" })));
  assert.equal(bad.success, false);
});

test("PROD-4: chosen project/villa must belong to the caller's org", () => {
  const s = read("src/features/guest-services/actions.ts");
  assert.equal((s.match(/formDataToInput\(formData\)/g) ?? []).length, 3);
  assert.match(s, /eq\(projects\.id, v\.projectId\), eq\(projects\.organizationId, organizationId\)/);
  assert.match(s, /eq\(villas\.id, v\.villaId\), eq\(projects\.organizationId, organizationId\)/);
});

test("PROD-5: sibling uids with a shared prefix get distinct, stable codes", () => {
  const feed = "1eda0d00-0000-0000-0000-000000000001";
  const a = externalBookingCode(feed, "airbnb-demo-uid-001@airbnb.com");
  const b = externalBookingCode(feed, "airbnb-demo-uid-002@airbnb.com");
  assert.notEqual(a, b);
  assert.equal(a, externalBookingCode(feed, "airbnb-demo-uid-001@airbnb.com"));
  assert.match(a, /^EXT-[0-9A-F]{12}$/);
  assert.notEqual(a, externalBookingCode("other-feed", "airbnb-demo-uid-001@airbnb.com"));
  assert.notEqual(a, "EXT-airbnb-demo-uid-"); // the legacy row in prod keeps its code
});

test("PROD-5: a unique violation links to the existing booking instead of throwing", () => {
  assert.ok(isUniqueViolation({ code: "23505" }));
  assert.ok(isUniqueViolation(new Error('duplicate key value violates unique constraint "bookings_booking_code_unique"')));
  assert.equal(isUniqueViolation(new Error("connection reset")), false);
  // CHANNEL-MANAGER-W1 moved materialise into the server-only sync engine.
  const s = read("src/features/integrations/calendar-sync/sync-engine.ts");
  assert.doesNotMatch(s, /externalUid\.slice\(0, 16\)/);
  assert.match(s, /if \(!isUniqueViolation\(err\)\) throw err;/);
});

test("PROD-4: default-on checkboxes can be switched off (hidden false + tick true)", () => {
  const fd = serviceForm();
  // unticked: only the hidden "false" is posted
  fd.append("guestVisible", "false");
  fd.append("requiresDate", "false");
  // ticked: hidden "false" then the checkbox "true" (last wins)
  fd.append("requiresTime", "false");
  fd.append("requiresTime", "true");
  const r = upsertServiceSchema.safeParse(formDataToInput(fd));
  assert.ok(r.success);
  assert.equal(r.data.guestVisible, false);
  assert.equal(r.data.requiresDate, false);
  assert.equal(r.data.requiresTime, true);
  // absent entirely (non-form caller) → documented defaults
  assert.equal(r.data.requiresAdminConfirmation, true);
  assert.equal(r.data.allowMultipleDays, false);
  assert.match(
    read("src/components/guest-services/service-editor.tsx"),
    /<input type="hidden" name=\{name\} value="false" \/>\s*<input\s+type="checkbox"/,
  );
});

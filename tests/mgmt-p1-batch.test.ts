/**
 * Stage 10.7 Phase 3 — Mgmt OS P1 batch + signup polish.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createVillaSchema } from "../src/features/villas/schema";
import { createBookingSchema, MAX_BOOKING_AMOUNT } from "../src/features/bookings/schema";
import { isUuid } from "../src/lib/route-params";
import { humaniseRole } from "../src/lib/role-display";

const read = (p: string) => readFileSync(p, "utf8");

const villaBase = {
  projectId: "0f0e0d0c-0b0a-4908-8706-050403020100",
  unitCode: "V-01",
  slug: "v-01",
  managementModel: "individual",
};

test("villa: empty numeric inputs stay empty (not 0)", () => {
  const r = createVillaSchema.parse({
    ...villaBase,
    bathrooms: "",
    builtAreaSqm: "",
    landAreaSqm: "",
    poolAreaSqm: "",
    currentNightlyRateUsd: "",
  });
  assert.equal(r.bathrooms, undefined);
  assert.equal(r.builtAreaSqm, undefined);
  assert.equal(r.landAreaSqm, undefined);
  assert.equal(r.poolAreaSqm, undefined);
  assert.equal(r.currentNightlyRateUsd, undefined);
  assert.equal(createVillaSchema.parse({ ...villaBase, bathrooms: "2.5" }).bathrooms, 2.5);
  assert.equal(createVillaSchema.parse({ ...villaBase, bathrooms: "0" }).bathrooms, 0);
});

test("villa: every status the form offers (incl. available / archived) saves", () => {
  for (const status of ["ready", "available", "archived", "out_of_service"]) {
    assert.equal(createVillaSchema.safeParse({ ...villaBase, status }).success, true, status);
  }
});

test("villa: row quick-edit cannot wipe columns it does not show", () => {
  const actions = read("src/features/villas/actions.ts");
  for (const k of ["bathrooms", "builtAreaSqm", "landAreaSqm", "poolAreaSqm", "viewType", "currentNightlyRateUsd"]) {
    assert.match(actions, new RegExp(`formData\\.has\\("${k}"\\)`), k);
  }
  assert.match(read("src/components/villas/villa-row-actions.tsx"), /basicOnly\n/);
  assert.match(read("src/features/villas/form.tsx"), /\{!basicOnly && \(/);
});

test("booking: IDR-sized amounts are accepted up to the numeric(14,2) limit", () => {
  assert.equal(MAX_BOOKING_AMOUNT, 999_999_999_999);
  const src = read("src/features/bookings/schema.ts") + read("src/features/bookings/by-type-actions.ts");
  assert.doesNotMatch(src, /max\(1_000_000\)/);
  assert.ok(createBookingSchema);
});

test("[id] pages: non-uuid segment is a 404, not a 500", () => {
  assert.equal(isUuid("calendar"), false);
  assert.equal(isUuid("1eda0002-0000-0000-0000-000000000020"), true);
  const pages = execSync(`find "src/app/(dashboard)/dashboard" -path "*\\[id\\]*" -name page.tsx`, { encoding: "utf8" })
    .trim()
    .split("\n");
  assert.ok(pages.length >= 50);
  for (const p of pages) {
    assert.match(read(p), /const \{ id \} = await params;\n\s*notFoundUnlessUuid\(id\);/, p);
  }
});

test("Wi-Fi: archive + restore mounted; archived network never revealed to guests", () => {
  const actions = read("src/features/villa-guides/actions.ts");
  assert.match(actions, /export async function archiveWifiCredentialAction/);
  assert.match(actions, /export async function restoreWifiCredentialAction/);
  const page = read("src/app/(dashboard)/dashboard/villa-guides/wifi/page.tsx");
  assert.match(page, /<RemoveButton kind="wifi"/);
  assert.match(page, /<RestoreWifiButton/);
  assert.match(read("src/features/guest-stays/reveal.ts"), /row\.status !== "active"/);
});

test("owner threads: fixed time zone (no hydration #418); onboard wizard has Cancel", () => {
  assert.match(read("src/app/(dashboard)/dashboard/owners/threads/_owner-threads-workspace.tsx"), /timeZone: "Asia\/Makassar"/);
  assert.match(read("src/components/owners/onboard-modal.tsx"), /onClick=\{\(\) => onOpenChange\(false\)\}>\s*Cancel/);
});

test("signup: trial tenant is tier 'starter' with an audit event; admin label; billing index; checkbox", () => {
  const signup = read("src/features/signup/actions.ts");
  assert.match(signup, /subscriptionTier: "starter"/);
  assert.match(signup, /action: "organization\.signup"/);
  assert.equal(humaniseRole("super_admin"), "Workspace admin");
  assert.equal(humaniseRole("property_manager"), "Property Manager");
  assert.match(read("next.config.mjs"), /source: "\/dashboard\/billing", destination: "\/dashboard\/billing\/upgrade"/);
  const css = read("src/styles/components/forms.css");
  assert.match(css, /\.check \.box \{\n  width: 18px; height: 18px; flex: none;/);
  assert.match(css, /\.check input \{[^}]*position: absolute; opacity: 0;/);
});

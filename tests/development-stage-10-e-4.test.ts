/**
 * Stage 10.E.4 — Villa-guides CRUD acceptance tests.
 *
 * The audit (operator-flagged) found 3 villa-guide list pages with
 * "Add but no Edit/Delete":
 *   /dashboard/villa-guides/sections
 *   /dashboard/villa-guides/emergency-contacts
 *   /dashboard/villa-guides/neighborhood
 *
 * All three already had `upsert*` actions that handle Edit when an
 * `id` is present in FormData. Sections also had `archiveGuideSection`.
 * 10.E.4 added archive actions for the other two (and wifi), then
 * wired the row UI. The forms now live in one file, guide-forms.tsx.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTACT_TYPES, PLACE_CATEGORIES, SECTION_KEYS } from "../src/features/villa-guides/schema";
import { CONTACTS, PAGES as PAGE_WORDS, PLACES } from "../src/components/villa-guides/kinds";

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

const ACTIONS = "src/features/villa-guides/actions.ts";
const SERVICES = "src/features/villa-guides/services.ts";
const FORMS = "src/components/villa-guides/guide-forms.tsx";

// ============================================================================
// 3 new archive server actions
// ============================================================================

test("10.E.4: 3 new archive actions shipped (contact / place / wifi)", () => {
  const src = read(ACTIONS);
  for (const fn of [
    "archiveEmergencyContactAction",
    "archiveNeighborhoodPlaceAction",
  ]) {
    assert.match(src, new RegExp(`export async function ${fn}\\b`));
  }
});

test("10.E.4: existing upsert + section actions intact (regression guard)", () => {
  const src = read(ACTIONS);
  for (const fn of [
    "upsertGuideSectionAction",
    "archiveGuideSectionAction",
    "upsertEmergencyContactAction",
    "upsertNeighborhoodPlaceAction",
    "upsertWifiAction",
  ]) {
    assert.match(src, new RegExp(`export async function ${fn}\\b`));
  }
});

test("10.E.4: every new archive action gates on villa_guide.write + soft-deletes", () => {
  const src = read(ACTIONS);
  for (const fn of [
    "archiveEmergencyContactAction",
    "archiveNeighborhoodPlaceAction",
  ]) {
    const body = src.match(
      new RegExp(`export async function ${fn}\\b[\\s\\S]*?return \\{ ok: true \\};`),
    )?.[0];
    assert.ok(body, `${fn} body not found`);
    assert.match(body!, /requirePermission\("villa_guide\.write"\)/);
    assert.match(body!, /status:\s*"archived"/);
    assert.match(body!, /recordAuditEvent/);
  }
});

test("10.E.4: Wi-Fi archive/restore share one gated, org-checked, audited status writer", () => {
  const src = read(ACTIONS);
  const body = src.match(
    /async function setWifiCredentialStatus\b[\s\S]*?return \{ ok: true \};/,
  )?.[0];
  assert.ok(body, "setWifiCredentialStatus body not found");
  assert.match(body!, /requirePermission\("villa_guide\.write"\)/);
  assert.match(body!, /anchorBelongsToOrg/);
  assert.match(body!, /\.set\(\{ status, /);
  assert.match(body!, /recordAuditEvent/);
  assert.match(body!, /if \(!row\)\s*return \{\s*ok:\s*false/);
  assert.match(src, /export async function archiveWifiCredentialAction[\s\S]{0,160}setWifiCredentialStatus\(formData, "archived"\)/);
  assert.match(src, /export async function restoreWifiCredentialAction[\s\S]{0,160}setWifiCredentialStatus\(formData, "active"\)/);
});

test("10.E.4: archive actions return 'not found' when row missing", () => {
  const src = read(ACTIONS);
  for (const fn of [
    "archiveEmergencyContactAction",
    "archiveNeighborhoodPlaceAction",
  ]) {
    const body = src.match(
      new RegExp(`export async function ${fn}\\b[\\s\\S]*?return \\{ ok: true \\};`),
    )?.[0];
    assert.ok(body);
    assert.match(body!, /if \(!row\)\s*return \{\s*ok:\s*false/);
  }
});

test("10.E.4: each archive action audit-logs the right key", () => {
  const src = read(ACTIONS);
  for (const key of [
    "villa_guide.contact.archive",
    "villa_guide.place.archive",
    "villa_guide.wifi.archive",
  ]) {
    assert.ok(src.includes(`"${key}"`), `audit key ${key} required`);
  }
});

test("10.E.4: each archive action revalidates the canonical list path", () => {
  const src = read(ACTIONS);
  for (const path of [
    "/dashboard/villa-guides/emergency-contacts",
    "/dashboard/villa-guides/neighborhood",
    "/dashboard/villa-guides/wifi",
  ]) {
    assert.ok(
      src.includes(`revalidatePath("${path}")`),
      `revalidatePath ${path} required`,
    );
  }
});

// ============================================================================
// Service-side row shape (extended for edit-modal preserve)
// ============================================================================

test("10.E.4: listEmergencyContactsAdmin returns notesMd (preserves field on edit-merge)", () => {
  const src = read(SERVICES);
  // Row shape must include notesMd so the merge-pattern doesn't null it
  // out when the edit modal omits it from user-edit values.
  const block = src.match(
    /export async function listEmergencyContactsAdmin[\s\S]*?return rows\.map[\s\S]*?\}\)\);/,
  )?.[0];
  assert.ok(block, "listEmergencyContactsAdmin body not found");
  assert.match(block!, /notesMd:\s*r\.c\.notesMd/);
});

test("10.E.4: listNeighborhoodAdmin returns description / address / urls / image (preserves on edit-merge)", () => {
  const src = read(SERVICES);
  const block = src.match(
    /export async function listNeighborhoodAdmin[\s\S]*?return rows\.map[\s\S]*?\}\)\);/,
  )?.[0];
  assert.ok(block);
  for (const field of [
    "descriptionMd",
    "address",
    "googleMapsUrl",
    "imageUrl",
  ]) {
    assert.match(
      block!,
      new RegExp(`${field}:\\s*r\\.p\\.${field}`),
      `listNeighborhoodAdmin must return ${field}`,
    );
  }
});

// ============================================================================
// Forms and page wiring
// ============================================================================

test("10.E.4: the forms are one client file that calls every upsert and archive action", () => {
  const src = read(FORMS);
  assert.match(src, /^"use client"/m);
  for (const fn of ["upsertGuideSectionAction", "upsertEmergencyContactAction", "upsertNeighborhoodPlaceAction", "upsertWifiAction"]) {
    assert.match(src, new RegExp(`send\\(${fn},`), `${fn} must be sent by a form`);
  }
  for (const [kind, fn] of [
    ["page", "archiveGuideSectionAction"],
    ["contact", "archiveEmergencyContactAction"],
    ["place", "archiveNeighborhoodPlaceAction"],
    ["wifi", "archiveWifiCredentialAction"],
  ]) {
    assert.match(src, new RegExp(`${kind}: \\{ act: ${fn},`));
  }
});

test("10.E.4: removing asks first", () => {
  assert.match(read(FORMS), /<ActButton label="Remove"[^\n]*sure=\{/);
});

test("10.E.4: an edit sends the id and keeps the place in the list", () => {
  const src = read(FORMS);
  for (const row of ["page", "contact", "place"]) {
    assert.match(src, new RegExp(`sortOrder: String\\(${row}\\?\\.sortOrder \\?\\? 0\\), \\.\\.\\.\\(${row} \\? \\{ id: ${row}\\.id \\}`));
  }
});

test("10.E.4: what a page is about is chosen once and not offered on edit", () => {
  assert.match(read(FORMS), /\{!page && \([\s\S]{0,300}words=\{PAGES\}/);
});

test("10.E.4: a form offers only the kinds the server accepts", () => {
  for (const [words, accepted] of [
    [CONTACTS, CONTACT_TYPES],
    [PLACES, PLACE_CATEGORIES],
    [PAGE_WORDS, SECTION_KEYS],
  ] as const) {
    for (const key of Object.keys(words)) assert.ok((accepted as readonly string[]).includes(key), `the server does not accept ${key}`);
  }
});

const PAGES = [
  { path: "src/app/(dashboard)/dashboard/villa-guides/sections/page.tsx", kind: "page", form: "PageButton" },
  { path: "src/app/(dashboard)/dashboard/villa-guides/emergency-contacts/page.tsx", kind: "contact", form: "ContactButton" },
  { path: "src/app/(dashboard)/dashboard/villa-guides/neighborhood/page.tsx", kind: "place", form: "PlaceButton" },
];

test("10.E.4: each list page has add, edit, remove and a page for an empty list", () => {
  for (const p of PAGES) {
    const src = read(p.path);
    assert.match(src, new RegExp(`<${p.form} places=\\{places\\}[^>]*/>`), `${p.path} add`);
    assert.match(src, new RegExp(`<${p.form} places=\\{places\\} ${p.kind}=`), `${p.path} edit`);
    assert.match(src, new RegExp(`<RemoveButton kind="${p.kind}"`), `${p.path} remove`);
    assert.match(src, /<WorkEmpty/, `${p.path} empty`);
  }
});

// ============================================================================
// Phase 10.E.4 closure
// ============================================================================

test("Phase 10.E.4: decisions doc shipped", () => {
  assert.ok(exists("tmp/stage-10-e-4-decisions.md"));
});

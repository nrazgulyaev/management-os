/**
 * PROD-6 — the knowledge base could not hold files.
 *
 *  - Drawings: "Add revision" asked for a pasted documents.id UUID; nothing in
 *    Dev OS could upload one (0 files in prod storage). Now the dialog uploads
 *    the file (signed direct-to-storage upload, server-issued path) and the
 *    revision points at it.
 *  - Quality standards were create-only: now edit, retire/restore and
 *    acceptable/unacceptable reference photos.
 *  - addDrawingRevision accepted any documentId (FK crash / cross-tenant ref);
 *    the revision image resolver signed any document id.
 *  - supersedeSpecification inserted outside its transaction.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  KB_UPLOAD_RULES,
  kbExtension,
  kbPathPrefix,
  kbValidateFile,
} from "../src/lib/development/knowledge-base/kb-upload-rules";

const read = (p: string) => readFileSync(p, "utf8");
const ACTIONS = "src/lib/development/server/knowledge-base/kb-file-actions.ts";

test("upload rules: drawings take PDF/images ≤50MB, QS photos images ≤15MB", () => {
  assert.equal(kbValidateFile("drawing", { type: "application/pdf", size: 40 * 1048576 }), null);
  assert.match(kbValidateFile("drawing", { type: "application/pdf", size: 51 * 1048576 })!, /limit is 50 MB/);
  assert.match(kbValidateFile("drawing", { type: "application/zip", size: 10 })!, /Unsupported/);
  assert.match(kbValidateFile("quality_standard", { type: "application/pdf", size: 10 })!, /Unsupported/);
  assert.equal(kbValidateFile("quality_standard", { type: "image/jpeg", size: 1048576 }), null);
  assert.equal(kbExtension("image/jpeg"), "jpg");
  assert.equal(kbPathPrefix("org-1", "drawing", "d-1"), "org/org-1/drawing/d-1/");
  assert.ok(KB_UPLOAD_RULES.drawing.accept.includes("application/pdf"));
});

test("upload actions: internal user + org, target checked in org, server-issued path re-verified", () => {
  const s = read(ACTIONS);
  assert.match(s, /^"use server";/);
  for (const fn of [
    "requestKbUploadAction",
    "completeDrawingRevisionUploadAction",
    "completeQualityStandardPhotoUploadAction",
    "removeQualityStandardPhotoAction",
  ]) {
    assert.match(s, new RegExp(`export async function ${fn}[\\s\\S]{0,260}await requireInternalUser\\(\\);[\\s\\S]{0,80}await requireOrgId\\(\\);`), fn);
  }
  // Target-in-org + path re-verification live in the shared internal module.
  const shared = read("src/lib/development/server/knowledge-base/kb-upload-server.ts");
  assert.match(shared, /^import "server-only";/);
  assert.match(shared, /eq\(drawings\.organizationId, organizationId\)/);
  assert.match(shared, /eq\(qualityStandards\.organizationId, organizationId\)/);
  // The client-returned path must be inside the caller's prefix + server uuid shape, and exist.
  assert.match(shared, /file\.path\.startsWith\(prefix\)/);
  assert.match(shared, /\^\[0-9a-f-\]\{36\}\\\.\[a-z0-9\]\{2,5\}\$/);
  assert.match(shared, /\.exists\(file\.path\)/);
  assert.match(s, /from "\.\/kb-upload-server"/);
  assert.match(s, /createSignedUploadUrl\(path\)/);
  // A failed revision insert must not leave an orphan document.
  assert.match(s, /await db\.delete\(documents\)\.where\(and\(eq\(documents\.id, doc\.documentId\), eq\(documents\.organizationId, organizationId\)\)\)/);
});

test("Add revision uploads a file instead of asking for a document UUID", () => {
  const ui = read("src/app/(development-app)/development-os/drawings/[code]/_add-revision-button.tsx");
  assert.doesNotMatch(ui, /Document ID|UUID of the uploaded/);
  assert.match(ui, /type="file"/);
  assert.match(ui, /uploadKbFile\("drawing", drawingId, file, setProgress\)/);
  assert.match(ui, /completeDrawingRevisionUploadAction\(/);
  const up = read("src/components/development/knowledge-base/kb-upload.ts");
  assert.match(up, /xhr\.open\("PUT", req\.signedUrl\)/);
});

test("documentId and signed URLs are org-scoped", () => {
  const actions = read("src/lib/development/server/drawings/drawing-actions.ts");
  assert.match(actions, /eq\(documents\.id, parsed\.documentId\),\s*eq\(documents\.organizationId, organizationId\)/);
  const resolver = read("src/app/(development-app)/development-os/drawings/[code]/_resolve-revision-image.ts");
  assert.match(resolver, /documentId: string,\s*organizationId: string,/);
  assert.match(resolver, /eq\(documents\.organizationId, organizationId\)/);
  assert.match(read("src/lib/development/server/boq/takeoff-queries.ts"), /resolveRevisionImage\(rev\.documentId, orgId\)/);
});

test("quality standards: edit, retire/restore and reference photos are mounted", () => {
  const actions = read("src/lib/development/server/quality-standards/quality-standard-actions.ts");
  assert.match(actions, /export async function updateQualityStandard[\s\S]{0,200}await requireInternalUser\(\);/);
  assert.match(actions, /export async function setQualityStandardActive[\s\S]{0,200}await requireInternalUser\(\);/);
  const page = read("src/app/(development-app)/development-os/quality-standards/[code]/page.tsx");
  assert.match(page, /<QualityStandardActions/);
  assert.match(page, /<ReferencePhotos standardId=\{q\.id\} kind="acceptable"/);
  assert.doesNotMatch(page, /id\.slice\(0, 8\)/);
  const q = read("src/lib/development/server/quality-standards/quality-standard-queries.ts");
  assert.match(q, /inArray\(documents\.id, documentIds\),\s*eq\(documents\.organizationId, organizationId\)/);
});

test("supersedeSpecification writes both rows inside one transaction", () => {
  const s = read("src/lib/development/server/specifications/specification-actions.ts");
  const fn = s.slice(s.indexOf("export async function supersedeSpecification"));
  assert.doesNotMatch(fn.slice(0, 1500), /await createSpecification\(/);
  assert.match(fn, /await tx\s*\.insert\(specifications\)/);
  assert.match(fn, /specification to supersede not found/);
});

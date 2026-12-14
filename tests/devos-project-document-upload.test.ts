import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  KB_UPLOAD_RULES,
  kbExtension,
  kbPathPrefix,
  kbValidateFile,
} from "../src/lib/development/knowledge-base/kb-upload-rules";

const MB = 1024 * 1024;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

test("project + permit uploads accept PDF, images, Word, Excel up to 50 MB", () => {
  for (const target of ["project_document", "permit"] as const) {
    for (const type of ["application/pdf", "image/jpeg", DOCX, XLSX, "application/msword"]) {
      assert.equal(kbValidateFile(target, { type, size: 2 * MB }), null, `${target} ${type}`);
    }
    assert.match(kbValidateFile(target, { type: "application/pdf", size: 51 * MB }) ?? "", /limit is 50 MB/);
    assert.match(kbValidateFile(target, { type: "application/x-msdownload", size: 1 }) ?? "", /Unsupported/);
  }
  // Existing targets unchanged.
  assert.match(kbValidateFile("quality_standard", { type: "application/pdf", size: 1 }) ?? "", /Unsupported/);
  assert.equal(KB_UPLOAD_RULES.drawing.maxBytes, 50 * MB);
});

test("office extensions fit the server's path check ({uuid}.{2-5 chars})", () => {
  for (const mime of [DOCX, XLSX, "application/msword", "application/vnd.ms-excel", "application/pdf"]) {
    const ext = kbExtension(mime);
    assert.match(`00000000-0000-0000-0000-000000000000.${ext}`, /^[0-9a-f-]{36}\.[a-z0-9]{2,5}$/);
    assert.notEqual(ext, "bin");
  }
  assert.equal(
    kbPathPrefix("org-1", "permit", "p-1"),
    "org/org-1/permit/p-1/",
  );
});

test("upload helpers stay internal; RPC modules export only actions", () => {
  const internal = readFileSync("src/lib/development/server/knowledge-base/kb-upload-server.ts", "utf8");
  assert.match(internal, /^import "server-only";/);
  assert.doesNotMatch(internal, /^"use server";/m);

  const kb = readFileSync("src/lib/development/server/knowledge-base/kb-file-actions.ts", "utf8");
  const kbExports = [...kb.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]);
  assert.ok(kbExports.every((n) => n.endsWith("Action")), kbExports.join(","));

  const proj = readFileSync("src/lib/development/server/documents/project-file-actions.ts", "utf8");
  assert.match(proj, /^"use server";/);
  const projExports = [...proj.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(projExports.sort(), [
    "completePermitDocumentUploadAction",
    "completeProjectDocumentUploadAction",
  ]);
});

test("project/permit uploads: auth, org scope and path re-verification", () => {
  const kb = readFileSync("src/lib/development/server/knowledge-base/kb-file-actions.ts", "utf8");
  // Issuing a signed URL for project/permit targets needs document-manage rights.
  assert.match(kb, /target === "project_document" \|\| target === "permit"[\s\S]{0,80}canManageEntity\("document"\)/);

  const internal = readFileSync("src/lib/development/server/knowledge-base/kb-upload-server.ts", "utf8");
  assert.match(internal, /eq\(projects\.organizationId, organizationId\)/);
  assert.match(internal, /eq\(projectPermits\.organizationId, organizationId\)/);
  assert.match(internal, /file\.path\.startsWith\(prefix\)/);
  assert.match(internal, /storage\.from\(KB_BUCKET\)\.exists\(file\.path\)/);

  const proj = readFileSync("src/lib/development/server/documents/project-file-actions.ts", "utf8");
  assert.equal((proj.match(/canManageEntity\("document"\)/g) ?? []).length, 2);
  assert.equal((proj.match(/requireOrgId\(\)/g) ?? []).length, 2);
  assert.match(proj, /eq\(projectPermits\.organizationId, organizationId\)/);
  assert.match(proj, /permit\.document_uploaded/);
});

test("permit page no longer asks for a raw document UUID", () => {
  const ctl = readFileSync(
    "src/app/(development-app)/development-os/projects/[slug]/permits/[id]/_controls.tsx",
    "utf8",
  );
  assert.doesNotMatch(ctl, /Document id \(UUID\)/);
  assert.match(ctl, /type="file"/);
  const tab = readFileSync(
    "src/app/(development-app)/development-os/projects/[slug]/_documents-tab.tsx",
    "utf8",
  );
  assert.doesNotMatch(tab, /Storage bucket/);
  assert.match(tab, /\/api\/documents\/\$\{d\.id\}\/download/);
});

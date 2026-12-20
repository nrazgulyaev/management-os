import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDevPhotoPath, canAddToReport, extForMime, isAllowedPhotoMime, photoTitle, resolvePhotoDestination, slugSegment } from "../src/lib/development/photos/photo-pure";

test("mime allow-list", () => {
  assert.ok(isAllowedPhotoMime("image/jpeg"));
  assert.ok(!isAllowedPhotoMime("application/pdf"));
  assert.ok(!isAllowedPhotoMime("image/svg+xml"));
});
test("extForMime prefers matching file ext, falls back per mime", () => {
  assert.equal(extForMime("image/jpeg", "a.JPEG"), "jpg");
  assert.equal(extForMime("image/png", "weird.exe"), "png");
  assert.equal(extForMime("image/webp"), "webp");
  assert.equal(extForMime("image/heic", ""), "heic");
});
test("slugSegment strips traversal", () => {
  assert.equal(slugSegment("../../Evil Proj"), "evil-proj");
  assert.equal(slugSegment("///"), "x");
});
test("paths: report by date, inbox by month", () => {
  const now = new Date("2026-12-20T10:00:00Z");
  assert.equal(buildDevPhotoPath({ projectSlug: "villa-x", target: "site_report", uniqueId: "u1", mime: "image/jpeg", fileName: "a.jpg", reportDate: "2026-12-18" }), "villa-x/2026-12-18/u1.jpg");
  assert.equal(buildDevPhotoPath({ projectSlug: "villa-x", target: "inbox", uniqueId: "u2", mime: "image/png", fileName: "a.png", now }), "villa-x/inbox/2026-12/u2.png");
  assert.equal(buildDevPhotoPath({ projectSlug: "p", target: "site_report", uniqueId: "u3", mime: "image/jpeg", fileName: "a.jpg", reportDate: "bad", now }), "p/2026-12-20/u3.jpg");
});
test("report open statuses", () => {
  assert.ok(canAddToReport("draft") && canAddToReport("submitted"));
  assert.ok(!canAddToReport("reviewed") && !canAddToReport("flagged"));
});
test("destination resolution", () => {
  assert.equal(resolvePhotoDestination({ siteReportId: "r", projectId: "p" }).target, "site_report");
  assert.equal(resolvePhotoDestination({ projectId: "p" }).target, "inbox");
  assert.ok(resolvePhotoDestination({}).error);
});
test("photoTitle", () => {
  assert.equal(photoTitle("  crack  ", "f.jpg"), "crack");
  assert.equal(photoTitle(null, "f.jpg"), "f.jpg");
});

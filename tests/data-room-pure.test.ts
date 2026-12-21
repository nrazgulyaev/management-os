import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateToken, hashToken, isWellFormedToken, grantStatus, validateNdaAck, needsNda,
  watermarkedFileName, summarizeViews, hashNdaText,
} from "../src/lib/development/data-room/data-room-pure";

const now = new Date("2026-12-21T10:00:00Z");

test("tokens are random, well formed, hashed deterministically", () => {
  const a = generateToken(), b = generateToken();
  assert.notEqual(a, b);
  assert.ok(isWellFormedToken(a));
  assert.ok(!isWellFormedToken("short"));
  assert.ok(!isWellFormedToken(a + "x"));
  assert.equal(hashToken(a), hashToken(a));
  assert.notEqual(hashToken(a), hashToken(b));
  assert.notEqual(hashToken(a), a);
  assert.equal(hashToken(a).length, 64);
});

test("grantStatus precedence: revoked > archived > expired > active", () => {
  const past = new Date(now.getTime() - 1000), future = new Date(now.getTime() + 1000);
  assert.equal(grantStatus({ revokedAt: null, expiresAt: null, roomStatus: "active" }, now), "active");
  assert.equal(grantStatus({ revokedAt: null, expiresAt: future, roomStatus: "active" }, now), "active");
  assert.equal(grantStatus({ revokedAt: null, expiresAt: past, roomStatus: "active" }, now), "expired");
  assert.equal(grantStatus({ revokedAt: null, expiresAt: now, roomStatus: "active" }, now), "expired");
  assert.equal(grantStatus({ revokedAt: past, expiresAt: future, roomStatus: "active" }, now), "revoked");
  assert.equal(grantStatus({ revokedAt: null, expiresAt: null, roomStatus: "archived" }, now), "room_archived");
});

test("NDA ack requires consent and a real name", () => {
  assert.equal(validateNdaAck("Jane Doe", false).ok, false);
  assert.equal(validateNdaAck("ab", true).ok, false);
  assert.equal(validateNdaAck("123 456", true).ok, false);
  const ok = validateNdaAck("  Jane   Doe ", true);
  assert.ok(ok.ok && ok.name === "Jane Doe");
  assert.equal(hashNdaText("a"), hashNdaText("a"));
});

test("needsNda only when required and not yet accepted", () => {
  assert.equal(needsNda({ ndaRequired: true }, { ndaAcceptedAt: null }), true);
  assert.equal(needsNda({ ndaRequired: true }, { ndaAcceptedAt: now }), false);
  assert.equal(needsNda({ ndaRequired: false }, { ndaAcceptedAt: null }), false);
});

test("watermarked filename", () => {
  assert.equal(watermarkedFileName("Deck.pdf", "Jane Doe / LP", true), "Deck__Jane-Doe-LP.pdf");
  assert.equal(watermarkedFileName("Deck.pdf", "x", false), "Deck.pdf");
  assert.equal(watermarkedFileName("noext", "x", true), "noext__x");
});

test("summarizeViews: per doc, per viewer, not-opened-yet", () => {
  const t = (m: number) => new Date(now.getTime() + m * 60000);
  const grants = [
    { id: "g1", status: "active" as const }, { id: "g2", status: "active" as const },
    { id: "g3", status: "revoked" as const }, { id: "g4", status: "active" as const },
  ];
  const views = [
    { grantId: "g1", documentId: "d1", action: "open", createdAt: t(1) },
    { grantId: "g1", documentId: "d1", action: "download", createdAt: t(2) },
    { grantId: "g2", documentId: "d1", action: "open", createdAt: t(3) },
    { grantId: "g2", documentId: null, action: "room_open", createdAt: t(4) },
    { grantId: "g4", documentId: null, action: "room_open", createdAt: t(5) },
  ];
  const s = summarizeViews(views, grants);
  const d1 = s.docs.find((d) => d.documentId === "d1")!;
  assert.deepEqual([d1.opens, d1.downloads, d1.viewers], [2, 1, 2]);
  assert.equal(s.viewers.find((v) => v.grantId === "g2")!.lastAt!.getTime(), t(4).getTime());
  assert.deepEqual(s.notOpenedYet.sort(), ["g4"]);
});

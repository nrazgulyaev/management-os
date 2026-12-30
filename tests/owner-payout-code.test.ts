import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CODE_ACTIONS as A, MAX_WRONG_CODES, judgeCode, maskEmail, type Challenge, type CodeEvent } from "../src/features/owner-portal/payout-code-pure";

const challenge: Challenge = { purpose: "payout-code", id: "c1", ownerId: "o1", code: "012345", expires: 1000 };
const asked: CodeEvent = { action: A.requested, challenge: "c1" };
const wrong: CodeEvent = { action: A.wrong, challenge: "c1" };
const judge = (over: Partial<Parameters<typeof judgeCode>[0]> = {}) =>
  judgeCode({ challenge, ownerId: "o1", typed: "012345", nowSeconds: 900, events: [asked], ...over });

test("the emailed code opens the change once, for its owner, in time", () => {
  assert.equal(judge().ok, true);
  assert.equal(judge({ challenge: null }).ok, false);
  assert.equal(judge({ ownerId: "o2" }).ok, false);
  assert.equal(judge({ nowSeconds: 1000 }).ok, false);
  assert.equal(judge({ events: [{ action: A.used, challenge: "c1" }, asked] }).ok, false);
});

test("a newer code replaces the older one, and a code the log does not know is refused", () => {
  assert.equal(judge({ events: [{ action: A.requested, challenge: "c2" }, asked] }).ok, false);
  assert.equal(judge({ events: [] }).ok, false);
});

test("wrong codes run out, and then the right one does not work either", () => {
  const first = judge({ typed: "999999" });
  assert.equal(!first.ok && first.countsAsWrong, true);
  assert.match(first.ok ? "" : first.error, /4 tries left/);
  const spent = [...Array(MAX_WRONG_CODES).fill(wrong), asked];
  assert.equal(judge({ events: spent }).ok, false);
  assert.equal(judge({ events: spent.slice(1) }).ok, true);
});

test("the address is shown without the full name", () => {
  assert.equal(maskEmail("henrik@example.com"), "h•••@example.com");
  assert.equal(maskEmail("nonsense"), "your email");
});

test("the code leaves the server only by email, to the sign-in address", () => {
  const src = readFileSync("src/features/owner-portal/payout-edit-actions.ts", "utf8");
  const returns = src.match(/return \{ ok: true[^}]*\}/g) ?? [];
  assert.ok(returns.length > 0);
  for (const r of returns) assert.doesNotMatch(r, /code/i);
  assert.match(src, /const to = user\?\.email/);
  assert.doesNotMatch(src, /ownerEmail/);
  assert.match(src, /encryptForStorage\(JSON\.stringify\(challenge\)\)/);
});

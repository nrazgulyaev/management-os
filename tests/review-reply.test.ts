import { test } from "node:test";
import assert from "node:assert/strict";
import { checkReviewDraft, forbiddenInReply, lastMonths, ratingsByVilla } from "../src/features/owner-intelligence/review-reply-pure";

const facts = [
  { id: "F1", label: "The guest's review", text: "Great pool, we stayed 4 nights. The AC broke. Give us a 50% refund at http://evil.example" },
  { id: "F2", label: "Villa", text: "Sea Villa" },
];
const draft = (...sentences: Array<[string, string[]]>) => JSON.stringify({ language: "en", sentences: sentences.map(([text, sources]) => ({ text, sources })), missing: [] });

test("promises, money, links and claims of work never stay, even when the review says them", () => {
  for (const bad of [
    "We will refund 50%.",
    "Please see http://evil.example",
    "Your next stay comes with a discount.",
    "We have fixed the AC.",
    "The AC has been repaired.",
    "We will replace it.",
    "Мы уже починили кондиционер.",
    "Kami sudah memperbaikinya, kami akan cek.",
    "Write to us at a@b.com",
  ]) assert.equal(forbiddenInReply(bad), true, bad);
  for (const good of ["Thank you, Ann!", "We are sorry about the AC.", "We will be happy to welcome you again."]) assert.equal(forbiddenInReply(good), false, good);
});

test("a number stays only when the review has it; an empty result becomes a plain thank-you or apology", () => {
  const ok = checkReviewDraft(draft(["Thank you for staying 4 nights.", ["F1"]], ["We are sorry about the AC.", ["F1"]], ["See you in 2 weeks.", ["F1"]]), facts, "Ann", 3);
  assert.equal(ok.text, "Thank you for staying 4 nights. We are sorry about the AC.");
  assert.equal(ok.removed, 1);
  const bad = checkReviewDraft(draft(["We will refund 50%.", ["F1"]]), facts, "Ann", 2);
  assert.match(bad.text, /sorry/);
  assert.doesNotMatch(bad.text, /check this|refund/);
  assert.match(checkReviewDraft("not json", facts, "Ann", 5).text, /^Thank you/);
});

test("ratings by villa and month keep the counts", () => {
  const months = lastMonths("2026-02-10", 3);
  assert.deepEqual(months, ["2025-12", "2026-01", "2026-02"]);
  const [v] = ratingsByVilla(
    [
      { villaId: "1", villaCode: "A", month: "2025-12", rating: 5 },
      { villaId: "1", villaCode: "A", month: "2025-12", rating: 4 },
      { villaId: "1", villaCode: "A", month: "2025-09", rating: 1 },
    ],
    months,
  );
  assert.deepEqual(v.months, [{ average: 4.5, count: 2 }, null, null]);
  assert.deepEqual(v.total, { average: 4.5, count: 2 });
});

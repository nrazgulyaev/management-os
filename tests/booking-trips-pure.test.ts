import { test } from "node:test";
import assert from "node:assert/strict";
import { SITE_LANGS } from "@/features/booking-site/pure";
import { tripText } from "@/features/booking-site/trip-text";
import { byLikes, cleanComment, cleanLine, perPerson, tripEndsAt } from "@/features/booking-site/trips-pure";

test("names and titles are one clean line", () => {
  assert.equal(cleanLine("  Anna \n  Maria ", 40), "Anna Maria");
  assert.equal(cleanLine("An\u202ena\u200b", 40), "Anna", "hidden characters cannot imitate another name");
  assert.equal(cleanLine("\u200b \u202e", 40), "");
  assert.equal(cleanLine("👩‍👩‍👧".repeat(30), 40).length > 0, true);
  assert.equal([...cleanLine("я".repeat(99), 40)].length, 40);
  assert.equal(cleanLine(null, 40), "");
});

test("comments keep line breaks and stay within the limit", () => {
  assert.equal(cleanComment("one\r\ntwo\n\n\n\n\nthree "), "one\ntwo\n\nthree");
  assert.equal([...cleanComment("x".repeat(3000))].length, 1000);
  assert.equal(cleanComment(" \n "), "");
});

test("shares cover the total and are never shown for one person", () => {
  assert.equal(perPerson(100_000n, 3), 33_400n);
  assert.equal(perPerson(100_000n, 3)! * 3n >= 100_000n, true);
  assert.equal(perPerson(90_000n, 3), 30_000n);
  assert.equal(perPerson(100_000n, 1), null);
  assert.equal(perPerson(0n, 4), null);
});

test("a trip lives half a year, or a month past a later stay", () => {
  const made = new Date("2027-01-01T00:00:00Z");
  assert.equal(tripEndsAt(made, null).toISOString().slice(0, 10), "2027-06-30");
  assert.equal(tripEndsAt(made, "2027-02-01").toISOString().slice(0, 10), "2027-06-30");
  assert.equal(tripEndsAt(made, "2027-12-01").toISOString().slice(0, 10), "2027-12-31");
});

test("most liked first, equal ones stay in order", () => {
  assert.deepEqual(byLikes([{ id: "a", likes: 0 }, { id: "b", likes: 2 }, { id: "c", likes: 0 }]).map((v) => v.id), ["b", "a", "c"]);
});

test("every language has every word", () => {
  const shape = (v: unknown): unknown => (typeof v === "object" && v ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v);
  for (const lang of SITE_LANGS) assert.deepEqual(shape(tripText(lang)), shape(tripText("en")), lang);
});

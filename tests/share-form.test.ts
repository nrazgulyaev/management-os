import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { firstDayFor, handoverMonths } from "../src/features/shares/pure";
import { poolSentence } from "../src/features/villa-pools/pure";

test("the forms say which rental pool decides the income", () => {
  assert.match(poolSentence({ name: "Three bedrooms", others: 1 }), /pool Three bedrooms and shares income equally with 1 other villa\./);
  assert.match(poolSentence({ name: "Three bedrooms", others: 5 }), /5 other villas\./);
  assert.match(poolSentence({ name: "Three bedrooms", others: 0 }), /alone so far/);
  assert.match(poolSentence(null), /stays with its owner/);
  assert.doesNotMatch(poolSentence(undefined), /This villa/);
});

test("a share is given in a villa, never in a whole project", () => {
  const form = readFileSync("src/app/(dashboard)/dashboard/shares/new/form.tsx", "utf8");
  assert.doesNotMatch(form, /name="(projectId|model)"/);
  assert.match(form, /name="villaId"/);
  assert.doesNotMatch(form, /type="date"|name="status"/, "owner and villa are enough");
});

test("a villa counts from its first booking, and never from days an earlier owner had", () => {
  assert.equal(firstDayFor("2026-12-31", null, []), "2026-12-01");
  assert.equal(firstDayFor("2026-12-31", "2026-10-14", []), "2026-10-01");
  assert.equal(firstDayFor("2026-12-31", "2027-02-03", []), "2026-12-01");
  assert.equal(firstDayFor("2026-12-31", "2026-08-02", [{ endsOn: "2026-09-30" }]), "2026-10-01");
  assert.equal(firstDayFor("2026-12-31", "2026-08-02", [{ endsOn: null }]), "2026-12-01");
  assert.equal(firstDayFor("2026-12-31", "2026-08-02", [{ endsOn: "2026-12-10" }]), "2026-12-01");
});

test("a sold villa leaves its last owner at least one month", () => {
  assert.deepEqual(handoverMonths("2026-12-31", ["2026-10-15"]), ["2026-12", "2026-11"]);
  assert.deepEqual(handoverMonths("2026-12-31", ["2026-12-01"]), []);
  assert.equal(handoverMonths("2026-12-31", ["2020-01-01"]).length, 12);
});

test("editing a villa without the old income field keeps what is stored", () => {
  const src = readFileSync("src/features/villas/actions.ts", "utf8");
  assert.equal(src.match(/managementModel: d\.managementModel/g)?.length, src.match(/formData\.has\("managementModel"\) && \{ managementModel/g)?.length);
});

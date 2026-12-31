import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  assert.match(readFileSync("src/features/shares/actions.ts", "utf8"), /if \(!parsed\.data\.villaId\) \{\s*return \{ ok: false/);
});

test("editing a villa without the old income field keeps what is stored", () => {
  const src = readFileSync("src/features/villas/actions.ts", "utf8");
  assert.equal(src.match(/managementModel: d\.managementModel/g)?.length, src.match(/formData\.has\("managementModel"\) && \{ managementModel/g)?.length);
});

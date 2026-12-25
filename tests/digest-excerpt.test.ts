import test from "node:test";
import assert from "node:assert/strict";
import { digestExcerpt } from "../src/components/digests/digest-excerpt";

test("digestExcerpt: markdown becomes plain text", () => {
  assert.equal(
    digestExcerpt("## Yesterday\n\n- **Two** arrivals\n- See [V-01](/villas/1)\n1. Call the _owner_"),
    "Two arrivals See V-01 Call the owner",
  );
});

test("digestExcerpt: a cut preview ends on a whole word", () => {
  const out = digestExcerpt("word ".repeat(39) + "abcde");
  assert.ok(out.endsWith("word…"));
});

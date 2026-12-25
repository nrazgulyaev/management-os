import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFields, missingEssentials } from "../src/features/villas/listing-card-pure";

const card = {
  title: "Sea villa", summary: null, description: "By the sea.", amenities: ["Pool"], maxGuests: 4,
  beds: [{ room: "Main", type: "King", count: 1 }], houseRules: null, checkInFrom: "14:00:00", checkOutUntil: null, cancellationPolicy: null,
  freeCancelDays: null, driverAddress: null,
};

test("only the title is compared; the rest is never guessed", () => {
  const f = Object.fromEntries(copyFields(card, "Old title").map((x) => [x.key, x]));
  assert.equal(f.title.state, "differs");
  assert.equal(f.title.platform, "Old title");
  assert.equal(f.description.state, "unknown");
  assert.equal(f.description.platform, null);
  assert.equal(f.summary.state, "empty");
  assert.equal(f.checkInFrom.value, "14:00");
  assert.equal(f.beds.value, "Main: 1 × King");
  assert.equal(copyFields(card, "Sea villa")[0].state, "same");
  assert.equal(copyFields(card, null)[0].state, "unknown");
});

test("what a card needs before the villa is sold", () => {
  assert.deepEqual(missingEssentials(card, 1), []);
  assert.deepEqual(missingEssentials(null, 0), ["title", "description", "number of guests", "at least one photo"]);
});

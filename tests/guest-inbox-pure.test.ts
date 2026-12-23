import { test } from "node:test";
import assert from "node:assert/strict";
import { baliInput, parseBaliTime, paymentState, proposeTask, renderSavedReply, sameExactParts, sendTimeProblem, unknownField } from "../src/features/inbox/guest-pure";

test("a saved reply is filled completely or not at all", () => {
  assert.deepEqual(renderSavedReply("Hi {{ guest_first_name }}, welcome to {{villa}}.", { guest_first_name: "Ann", villa: "Sea" }), { ok: true, text: "Hi Ann, welcome to Sea." });
  const hole = renderSavedReply("Code {{booking_code}} at {{check_in_time}}", { booking_code: "AB1", check_in_time: "" });
  assert.ok(!hole.ok && /check-in time/.test(hole.error));
  assert.ok(!renderSavedReply("Hi {{guest_name}}", {}).ok);
  assert.ok(!renderSavedReply("Hi {{villa", { villa: "Sea" }).ok);
  assert.ok(!renderSavedReply("{{constructor}}", {}).ok);
  assert.equal(unknownField("{{villa}} {{nope}}"), "nope");
  assert.equal(unknownField("{{villa}}"), null);
});

test("a translation must keep numbers, links and codes", () => {
  assert.ok(sameExactParts("Check-in is at 15:00, see https://maps.example.com/x?q=1.", "Заезд в 15:00, смотрите https://maps.example.com/x?q=1"));
  assert.ok(!sameExactParts("Check-in is at 15:00", "Check-in pukul 14:00"));
  assert.ok(!sameExactParts("Check-in is at 15:00", "Check-in pukul 3 sore"));
  assert.ok(!sameExactParts("Booking HMABC123", "Pesanan HMABC124"));
  assert.ok(!sameExactParts("Booking HMABCDEF", "Pesanan"));
  assert.ok(!sameExactParts("https://a.example.com/1", "https://a.example.com/2"));
  assert.ok(!sameExactParts("Hello", "Halo, 2 malam"));
});

test("send later is Bali time", () => {
  const at = parseBaliTime("2027-01-05T09:30")!;
  assert.equal(at.toISOString(), "2027-01-05T01:30:00.000Z");
  assert.equal(baliInput(at), "2027-01-05T09:30");
  assert.equal(parseBaliTime("2027-02-31T09:30"), null);
  assert.equal(parseBaliTime("tomorrow"), null);
  const now = new Date("2027-01-05T00:00:00Z");
  assert.equal(sendTimeProblem(at, now), null);
  assert.ok(sendTimeProblem(new Date("2027-01-04T00:00:00Z"), now));
  assert.ok(sendTimeProblem(null, now));
});

test("a task is proposed from keywords", () => {
  assert.deepEqual([proposeTask("Water is leaking from the ceiling").category, proposeTask("Water is leaking from the ceiling").priority], ["maintenance", "urgent"]);
  assert.equal(proposeTask("AC is not working").priority, "high");
  assert.equal(proposeTask("Can we get fresh towels?").category, "housekeeping");
  assert.equal(proposeTask("Kami butuh sabun").category, "procurement");
  assert.equal(proposeTask("Кондиционер не работает").category, "maintenance");
  assert.equal(proposeTask("Can you book a massage?").category, "guest_request");
  assert.ok(proposeTask("x".repeat(300)).title.length <= 100);
});

test("payment words", () => {
  assert.equal(paymentState(10000, 10000, false), "paid");
  assert.equal(paymentState(10000, 4000, false), "part");
  assert.equal(paymentState(10000, 0, false), "due");
  assert.equal(paymentState(10000, 0, true), "platform");
  assert.equal(paymentState(0, 0, false), "none");
});

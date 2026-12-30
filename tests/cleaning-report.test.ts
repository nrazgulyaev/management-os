import { test } from "node:test";
import assert from "node:assert/strict";
import { followUpOfReason, parseNote, parsePhoto, stepsOf } from "../src/features/operations/cleaning-report-pure";
import { linenMissing, linenTotal, linenWords } from "../src/features/operations/linen-pure";

test("a note becomes its English and at most three tasks", () => {
  const p = (title: string, kind = "repair") => ({ kind, title, urgent: false });
  const r = parseNote("```json\n" + JSON.stringify({ english: "The tap leaks.", problems: [p("Fix the tap"), p("Buy soap", "supplies"), p("Odd", "bomb"), p("Fourth one")] }) + "\n```");
  assert.equal(r?.english, "The tap leaks.");
  assert.deepEqual(r?.problems.map((x) => x.kind), ["repair", "supplies", "other"]);
});

test("an answer that is not what was asked for is no answer", () => {
  for (const a of ["", "Sure!", "{}", '{"english": ""}']) assert.equal(parseNote(a), null, a);
  assert.equal(parsePhoto('{"verdict":"perfect","english":"x","indonesian":"x"}'), null);
});

test("damage on a photo always asks for a look", () => {
  assert.equal(parsePhoto('{"verdict":"ok","damage":true,"english":"Torn","indonesian":"Robek"}')?.verdict, "look");
  assert.equal(parsePhoto('{"verdict":"ok","damage":false,"english":"Tidy","indonesian":"Rapi"}')?.verdict, "ok");
});

test("a tapped reason becomes work for others only where others can help", () => {
  assert.deepEqual(followUpOfReason("Something is broken", "Kitchen lamp"), { kind: "repair", title: "Repair: Kitchen lamp", urgent: false });
  assert.equal(followUpOfReason("It has run out", null)?.kind, "supplies");
  assert.equal(followUpOfReason("The guest is still inside", null), null);
});

test("the last step wins, and silence shows only near the start", () => {
  const start = new Date("2026-12-25T04:00:00Z");
  const before = (min: number) => new Date(start.getTime() - min * 60_000);
  const t = { status: "scheduled", assigned: true, acceptedAt: null, onWayAt: null, startedAt: null, finishedAt: null, start };
  assert.deepEqual([stepsOf(t, before(60)).silent, stepsOf(t, before(10)).silent], [false, true]);
  assert.equal(stepsOf({ ...t, acceptedAt: before(50) }, before(10)).now, "accepted");
  assert.equal(stepsOf({ ...t, acceptedAt: before(50), onWayAt: before(20) }, before(10)).now, "on_way");
  assert.equal(stepsOf({ ...t, status: "in_progress", onWayAt: before(20) }, start).now, "started");
  assert.equal(stepsOf({ ...t, assigned: false }, start).now, null);
});

test("missing linen is only what did not come back", () => {
  const missing = linenMissing({ sheet: 10, bath_towel: 8, pillowcase: 2 }, { sheet: 8, bath_towel: 9 });
  assert.deepEqual(missing, { sheet: 2, pillowcase: 2 });
  assert.equal(linenTotal(missing), 4);
  assert.equal(linenWords(missing), "2 sheets, 2 pillowcases");
});

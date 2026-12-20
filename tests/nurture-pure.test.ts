/**
 * Dev OS lead nurture + speed-to-lead — pure logic: placeholders, STOP
 * keywords, Bali send window, WhatsApp 24h window, SLA working minutes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_SLA,
  describeMinutes,
  firstNameOf,
  insideWhatsAppWindow,
  isStopMessage,
  median,
  nextSendWindow,
  phoneDigits,
  renderTemplate,
  scheduleStep,
  slaMinutesBetween,
  unknownPlaceholders,
} from "../src/lib/development/sales/nurture-pure";

test("placeholders render; unknown ones are kept and reported", () => {
  const out = renderTemplate("Hi {{first_name}}, {{project}} by {{company}} {{prise}}", { first_name: "Anna", project: "Uluwatu Ridge", company: "Arconique" });
  assert.equal(out, "Hi Anna, Uluwatu Ridge by Arconique {{prise}}");
  assert.equal(renderTemplate("Hi {{ first_name }}", {}), "Hi there");
  assert.deepEqual(unknownPlaceholders("{{first_name}} {{prise}} {{prise}}"), ["prise"]);
  assert.equal(firstNameOf("  Anna  Schmidt "), "Anna");
  assert.equal(firstNameOf(""), "there");
});

test("STOP keywords in several languages, but not inside sentences", () => {
  for (const s of ["STOP", "stop.", " Unsubscribe! ", "berhenti", "Стоп", "отписаться"]) assert.equal(isStopMessage(s), true, s);
  for (const s of ["please stop by tomorrow", "Can we stop the reservation?", "", null]) assert.equal(isStopMessage(s), false, String(s));
});

test("phone digits", () => {
  assert.equal(phoneDigits("+62 812-3456-789"), "628123456789");
  assert.equal(phoneDigits("whatsapp:+62812"), null);
});

test("messages only go out 09:00–19:00 Bali time", () => {
  // 10:00 WITA → as is.
  const inside = new Date("2026-12-21T02:00:00Z");
  assert.equal(nextSendWindow(inside).toISOString(), inside.toISOString());
  // 22:00 WITA → next day 09:00 WITA (01:00Z).
  assert.equal(nextSendWindow(new Date("2026-12-21T14:00:00Z")).toISOString(), "2026-12-22T01:00:00.000Z");
  // 06:00 WITA → same day 09:00 WITA.
  assert.equal(nextSendWindow(new Date("2026-12-20T22:00:00Z")).toISOString(), "2026-12-21T01:00:00.000Z");
  // 18:30 WITA + 2h delay → 20:30 → next morning.
  assert.equal(scheduleStep(new Date("2026-12-21T10:30:00Z"), 2).toISOString(), "2026-12-22T01:00:00.000Z");
});

test("WhatsApp free text only within 24h of the buyer's last message", () => {
  const now = new Date("2026-12-21T10:00:00Z");
  assert.equal(insideWhatsAppWindow(new Date("2026-12-20T11:00:00Z"), now), true);
  assert.equal(insideWhatsAppWindow(new Date("2026-12-20T09:00:00Z"), now), false);
  assert.equal(insideWhatsAppWindow(null, now), false);
});

test("SLA counts working minutes only (Bali, business days)", () => {
  const s = DEFAULT_SLA; // 09:00–18:00
  // Mon 17:50 WITA → Tue 09:10 WITA = 10 + 10 = 20 working minutes.
  assert.equal(slaMinutesBetween(new Date("2026-12-21T09:50:00Z"), new Date("2026-12-22T01:10:00Z"), s), 20);
  // Wed 23 Dec 17:30 WITA → Mon 28 Dec 09:30 WITA: 24 cuti, 25 Christmas, weekend → 30 + 30 = 60.
  assert.equal(slaMinutesBetween(new Date("2026-12-23T09:30:00Z"), new Date("2026-12-28T01:30:00Z"), s), 60);
  // Plain wall clock when working-hours mode is off.
  assert.equal(slaMinutesBetween(new Date("2026-12-21T09:50:00Z"), new Date("2026-12-22T01:10:00Z"), { ...s, workingHoursOnly: false }), 920);
  // Company closed day is skipped.
  assert.equal(
    slaMinutesBetween(new Date("2026-12-21T09:50:00Z"), new Date("2026-12-23T01:10:00Z"), s, new Set(["2026-12-22"])),
    20,
  );
});

test("helpers", () => {
  assert.equal(describeMinutes(45), "45 min");
  assert.equal(describeMinutes(125), "2 h 5 min");
  assert.equal(describeMinutes(60 * 26), "1 d 2 h");
  assert.equal(median([5, 1, 9]), 5);
  assert.equal(median([1, 2, 3, 4]), 3);
  assert.equal(median([]), null);
});

test("guards: actions take org from session; new sequences start off; lead org stamped", () => {
  const actions = readFileSync("src/lib/development/server/sales/nurture-actions.ts", "utf8");
  assert.match(actions, /await requireOrgId\(\)/);
  assert.doesNotMatch(actions, /organizationId:\s*z\./);
  const sqlFile = readFileSync("drizzle/0209_lead_nurture.sql", "utf8");
  assert.match(sqlFile, /is_active boolean NOT NULL DEFAULT false/);
  const lead = readFileSync("src/lib/development/server/lead-actions.ts", "utf8");
  assert.match(lead, /organizationId: roleOrgId/);
  const engine = readFileSync("src/lib/development/server/sales/nurture-engine.ts", "utf8");
  assert.match(engine, /ON CONFLICT \(enrollment_id, step_order\) DO NOTHING/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { LANGUAGES, formatMoney, lastWeekStart, monthSegments, renderWeekly, whatsappVariables, type WeeklyContent } from "../src/features/owner-weekly/weekly-pure";

test("last week is the full Monday-to-Sunday before today", () => {
  assert.equal(lastWeekStart("2026-10-05"), "2026-09-28");
  assert.equal(lastWeekStart("2026-10-11"), "2026-09-28");
  assert.equal(lastWeekStart("2026-10-12"), "2026-10-05");
});

test("a week that crosses a month or a year is cut at the boundary", () => {
  assert.deepEqual(monthSegments("2026-09-28"), [
    { monthStart: "2026-09-01", monthEnd: "2026-09-30", from: "2026-09-28", to: "2026-09-30" },
    { monthStart: "2026-10-01", monthEnd: "2026-10-31", from: "2026-10-01", to: "2026-10-04" },
  ]);
  assert.equal(monthSegments("2026-12-28")[1].to, "2027-01-03");
  assert.equal(monthSegments("2026-09-07").length, 1);
});

const content: WeeklyContent = {
  weekStart: "2026-09-28",
  weekEnd: "2026-10-04",
  money: [{ currency: "IDR", grossMinor: "1234567800", netMinor: "-5000" }],
  nights: 3,
  availableNights: 7,
  arrivals: [{ villa: "A-1", checkIn: "2026-10-06", nights: 4 }],
  works: [{ villa: "A-1", cleanings: 2, repairsDone: 1, repairsOpen: 0 }],
};

test("money and dates follow the language", () => {
  assert.match(formatMoney("1234567800", "IDR", "en"), /12,345,678/);
  assert.match(formatMoney("1234567800", "IDR", "id"), /12\.345\.678/);
  const [en, id, ru] = LANGUAGES.map((l) => renderWeekly(content, l, "Sam <b>", "Brand"));
  assert.match(en.text, /28 September – 4 October/);
  assert.match(id.text, /4 Oktober/);
  assert.match(ru.text, /4 октября/);
  assert.match(en.text, /43% \(3 of 7 nights\)/);
  assert.ok(!en.html.includes("<b>"), "names are escaped");
  for (const m of [en, id, ru]) assert.ok(!/\{\w+\}/.test(m.text), "every placeholder is filled");
});

test("an empty week says so, and the WhatsApp values are never empty", () => {
  const empty = { ...content, money: [], nights: 0, availableNights: 0, arrivals: [], works: [] };
  assert.match(renderWeekly(empty, "en", "Sam", "Brand").text, /No arrivals[\s\S]*No cleaning or repairs/);
  const v = whatsappVariables(empty, "en");
  assert.deepEqual(Object.keys(v), ["1", "2", "3", "4", "5"]);
  assert.ok(Object.values(v).every((x) => x.length > 0));
});

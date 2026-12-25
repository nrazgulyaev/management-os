import assert from "node:assert/strict";
import { test } from "node:test";
import { arrivalInstant, baliClock, baliDay, mayNameTime, parseReading, thanksText, timeLine, whyNotAsk, type StayTimes } from "../src/features/stay-times/stay-times-pure";

const dates = { checkIn: "2026-12-26", checkOut: "2026-12-30" };
const none = { at: null, words: null, form: null, askedAt: null };
const times = (o: Partial<StayTimes> = {}): StayTimes => ({ arrival: none, departure: none, canWrite: true, checkInFrom: "15:00", checkOutUntil: "11:00", ...o });
const read = (message: string, answer: unknown) => parseReading(JSON.stringify(answer), message, dates)!;
const arrival = (message: string, time: string, quote: string, next_day = false) => read(message, { arrival: { time, next_day, quote }, departure: null, requests: [] }).arrival;

test("a time counts only when the guest's own words carry it", () => {
  assert.equal(baliClock(arrival("We come around 3pm", "15:00", "around 3pm")!.at.toISOString()), "15:00");
  assert.equal(baliClock(arrival("приедем в 15.30", "15:30", "в 15.30")!.at.toISOString()), "15:30");
  assert.equal(baliClock(arrival("at noon", "12:00", "at noon")!.at.toISOString()), "12:00");
  assert.equal(arrival("half past three", "15:30", "half past three"), undefined);
  assert.equal(arrival("We come around 3pm", "17:00", "around 3pm"), undefined);
  assert.equal(arrival("We come around 3pm", "15:00", "at 15:00"), undefined);
  assert.equal(arrival("We come around 3pm", "25:00", "around 3pm"), undefined);
});

test("after midnight is the night that follows the arrival date", () => {
  const at = arrival("we land late, at the villa 1:30 at night", "01:30", "1:30 at night", true)!.at.toISOString();
  assert.equal(baliDay(at), "2026-12-27");
  assert.equal(arrival("tomorrow 15:00", "15:00", "15:00", true), undefined);
  assert.equal(arrivalInstant("2026-12-31", "01:00")!.toISOString(), "2026-12-31T17:00:00.000Z");
  assert.equal(arrivalInstant("2026-12-31", "15:00")!.toISOString(), "2026-12-31T07:00:00.000Z");
  assert.equal(arrivalInstant("2026-12-31", "3pm"), null);
});

test("requests need the guest's words and a known type, once each", () => {
  const r = read("Leaving at 10, yes a taxi please", {
    arrival: null,
    departure: { time: "10:00", quote: "at 10" },
    requests: [{ type: "transfer", quote: "a taxi please" }, { type: "transfer", quote: "taxi" }, { type: "helicopter", quote: "yes" }, { type: "massage", quote: "a massage" }],
  });
  assert.equal(baliDay(r.departure!.at.toISOString()), "2026-12-30");
  assert.deepEqual(r.requests, [{ type: "transfer", quote: "a taxi please" }]);
});

test("an unusable answer is null, not an empty reading", () => {
  assert.equal(parseReading("sorry", "at 3", dates), null);
  assert.deepEqual(read("hi", { arrival: null, departure: null }), { requests: [] });
});

test("only messages that can name an hour are sent to the AI", () => {
  for (const yes of ["at 3", "в полдень", "jam sebelas", "around noon"]) assert.equal(mayNameTime(yes), true, yes);
  for (const no of ["Thank you!", "Where is the pool towel?", "Спасибо"]) assert.equal(mayNameTime(no), false, no);
});

test("the line says when the villa's hours do not allow it", () => {
  const at = (iso: string) => ({ ...none, at: iso });
  assert.deepEqual(timeLine("arrival", dates.checkIn, times({ arrival: at("2026-12-26T08:00:00Z") })), { text: "at 16:00", outside: false, known: true });
  assert.deepEqual(timeLine("arrival", dates.checkIn, times({ arrival: at("2026-12-26T02:00:00Z") })), { text: "at 10:00, check-in is from 15:00", outside: true, known: true });
  assert.equal(timeLine("departure", dates.checkOut, times({ departure: at("2026-12-30T06:00:00Z") }))!.outside, true);
  assert.equal(timeLine("arrival", dates.checkIn, times({ arrival: { ...none, askedAt: "2026-12-25T00:00:00Z" } }))!.known, false);
  assert.equal(timeLine("arrival", dates.checkIn, times()), null);
});

test("a known time or a question from today is not asked again", () => {
  const now = new Date("2026-12-25T10:00:00Z");
  assert.equal(whyNotAsk("arrival", none, now), null);
  assert.match(whyNotAsk("arrival", { ...none, at: "2026-12-26T08:00:00Z" }, now)!, /16:00/);
  assert.ok(whyNotAsk("arrival", { ...none, askedAt: "2026-12-25T00:00:00Z" }, now));
  assert.equal(whyNotAsk("arrival", { ...none, askedAt: "2026-12-24T00:00:00Z" }, now), null);
  assert.ok(whyNotAsk("arrival", { ...none, form: "about 14:00" }, now));
  assert.equal(whyNotAsk("arrival", { ...none, form: "not sure yet" }, now), null);
});

test("the thank-you promises nothing a person has to agree", () => {
  const t = thanksText({ departure: new Date("2026-12-30T06:00:00Z") }, ["transfer"], times(), dates);
  assert.match(t, /leave at 14:00/);
  assert.match(t, /Check-out is by 11:00, so our team will write/);
  assert.match(t, /request for a car and will confirm/);
});

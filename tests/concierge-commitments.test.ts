import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractCommitmentsHeuristic,
  isStaffOutbound,
  parseAiCommitments,
  parseDueAt,
  commitmentUrgency,
} from "../src/features/concierge/commitments-pure";

// 2026-12-21 (Monday) 10:00 WITA == 02:00 UTC
const SENT = new Date("2026-12-21T02:00:00Z");
const wita = (iso: string) => new Date(`${iso}+08:00`).getTime();

test("EN: driver at 9am -> tomorrow if 9am already passed", () => {
  const r = extractCommitmentsHeuristic("Sure! We'll send a driver at 9am.", SENT);
  assert.equal(r.length, 1);
  assert.equal(r[0].dueAt?.getTime(), wita("2026-12-22T09:00:00"));
});
test("EN: fix AC tomorrow (day only -> 17:00)", () => {
  const r = extractCommitmentsHeuristic("I'll fix the AC tomorrow.", SENT);
  assert.equal(r.length, 1);
  assert.equal(r[0].dueAt?.getTime(), wita("2026-12-22T17:00:00"));
});
test("EN: late checkout 2pm confirmed (generic + time)", () => {
  const r = extractCommitmentsHeuristic("Late checkout 2pm confirmed.", SENT);
  assert.equal(r.length, 1);
  assert.equal(r[0].dueAt?.getTime(), wita("2026-12-21T14:00:00"));
});
test("ID: kami akan kirim sopir besok pukul 9", () => {
  const r = extractCommitmentsHeuristic("Baik, kami akan kirim sopir besok pukul 9.", SENT);
  assert.equal(r.length, 1);
  assert.equal(r[0].dueAt?.getTime(), wita("2026-12-22T09:00:00"));
});
test("RU: пришлём водителя завтра в 9 утра / в 14:00", () => {
  const a = extractCommitmentsHeuristic("Мы пришлём водителя завтра в 9 утра.", SENT);
  assert.equal(a[0].dueAt?.getTime(), wita("2026-12-22T09:00:00"));
  const b = extractCommitmentsHeuristic("Поздний выезд подтверждён: в 14:00.", SENT);
  assert.equal(b[0].dueAt?.getTime(), wita("2026-12-21T14:00:00"));
});
test("weekday and relative parsing", () => {
  assert.equal(parseDueAt("on Friday at 4pm", SENT)?.getTime(), wita("2026-12-25T16:00:00"));
  assert.equal(parseDueAt("in 2 hours", SENT)?.getTime(), SENT.getTime() + 2 * 3600_000);
  assert.equal(parseDueAt("через 30 минут", SENT)?.getTime(), SENT.getTime() + 30 * 60_000);
  assert.equal(parseDueAt("besok pagi", SENT)?.getTime(), wita("2026-12-22T09:00:00"));
});
test("no time -> due null but still a commitment for strong verbs", () => {
  const r = extractCommitmentsHeuristic("We will send the invoice.", SENT);
  assert.equal(r.length, 1);
  assert.equal(r[0].dueAt, null);
});
test("non-promises are ignored", () => {
  assert.equal(extractCommitmentsHeuristic("Thank you for your message!", SENT).length, 0);
  assert.equal(extractCommitmentsHeuristic("Will you need a driver tomorrow?", SENT).length, 0);
  assert.equal(extractCommitmentsHeuristic("Happy to help, let me know.", SENT).length, 0);
  assert.equal(extractCommitmentsHeuristic("Pool is open 8-20, price 2 guests.", SENT).length, 0);
});
test("only staff outbound qualifies", () => {
  assert.equal(isStaffOutbound({ direction: "inbound", isStaff: false }), false);
  assert.equal(isStaffOutbound({ direction: "outbound", isStaff: false }), false);
  assert.equal(isStaffOutbound({ direction: "outbound", isStaff: true }), true);
});
test("AI output parsing + bad output falls back", () => {
  const ok = parseAiCommitments('```json\n[{"text":"Send driver","due":"2026-12-22T09:00"}]\n```');
  assert.equal(ok?.length, 1);
  assert.equal(ok?.[0].dueAt?.getTime(), wita("2026-12-22T09:00:00"));
  assert.equal(ok?.[0].extractedBy, "ai");
  assert.equal(parseAiCommitments("not json at all"), null);
  assert.deepEqual(parseAiCommitments("[]"), []);
});
test("urgency", () => {
  assert.equal(commitmentUrgency(new Date(SENT.getTime() - 1), SENT), "overdue");
  assert.equal(commitmentUrgency(new Date(SENT.getTime() + 3600_000), SENT), "due_soon");
  assert.equal(commitmentUrgency(new Date(SENT.getTime() + 9 * 3600_000), SENT), "upcoming");
  assert.equal(commitmentUrgency(null, SENT), "no_due");
});

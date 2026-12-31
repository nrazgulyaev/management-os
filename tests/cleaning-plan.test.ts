import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanerFits, dayTrouble, nextStep, planCleaning, workedMinutes, usualMinutes, type Cleaner, type CleaningTask, type DayClock, type VillaDay } from "@/features/operations/cleaning-plan-pure";

const at = (hhmm: string) => new Date(`2026-12-25T${hhmm}:00+08:00`);
const hm = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16);
const clock = (now: string): DayClock => ({ now: at(now), opens: at("08:00"), closes: at("20:00") });
const villa = (code: string, out?: string | null, inn?: string | null, more: Partial<VillaDay> = {}): VillaDay => ({
  villaId: code,
  villaCode: code,
  closed: false,
  staying: false,
  cleaned: false,
  leaving: out ? { bookingId: `${code}-out`, guest: "Ann B.", at: at(out), state: "expected" } : null,
  arriving: inn ? { bookingId: `${code}-in`, guest: "Tom C.", at: at(inn), here: false } : null,
  ...more,
});
const task = (villaId: string, minutes = 120, more: Partial<CleaningTask> = {}): CleaningTask => ({
  id: `t-${villaId}`,
  villaId,
  title: "Checkout cleaning",
  minutes,
  state: "todo",
  cleanerId: null,
  startedAt: null,
  ...more,
});
const wayan: Cleaner = { id: "a", name: "Wayan" };
const ketut: Cleaner = { id: "b", name: "Ketut" };
const line = (v: VillaDay[], t: CleaningTask[], c: Cleaner[], now = "08:30") =>
  planCleaning(v, t, c, clock(now)).map((s) => `${s.villaId} ${s.cleanerId} ${hm(s.start)}-${hm(s.end)}`);

test("the villa whose guest comes first is cleaned first, after its guest has left", () => {
  assert.deepEqual(line([villa("V1", "11:00", "18:00"), villa("V2", "11:00", "14:00"), villa("V3", "11:00")], [task("V1"), task("V2"), task("V3")], [wayan]), [
    "V2 a 11:00-13:00",
    "V1 a 13:15-15:15",
    "V3 a 15:30-17:30",
  ]);
});

test("work is shared so that nobody waits for a busy cleaner", () => {
  assert.deepEqual(line([villa("V1", "11:00", "14:00"), villa("V2", "11:00", "14:00")], [task("V1"), task("V2")], [wayan, ketut]), ["V1 a 11:00-13:00", "V2 b 11:00-13:00"]);
});

test("a villa given to a person stays with them, and one being cleaned keeps its time", () => {
  const plan = planCleaning(
    [villa("V1", "09:00"), villa("V2", "10:00", "14:00"), villa("V3", "10:00")],
    [task("V1", 120, { cleanerId: "a", state: "doing", startedAt: at("09:10") }), task("V2", 60, { cleanerId: "a" }), task("V3", 60)],
    [wayan, ketut],
    clock("10:00"),
  );
  assert.deepEqual(plan.map((s) => `${s.villaId} ${s.cleanerId} ${s.kind} ${hm(s.start)}`), ["V1 a doing 09:10", "V3 b proposed 10:00", "V2 a given 11:25"]);
});

test("a guest who has not left on time moves the start, one who left early lets it begin now", () => {
  const inside = villa("V1", "11:00", "14:00", { leaving: { bookingId: "x", guest: "Ann B.", at: at("11:00"), state: "inside" } });
  assert.deepEqual(line([inside], [task("V1")], [wayan], "11:20"), ["V1 a 11:50-13:50"]);
  assert.equal(nextStep(inside, [task("V1")], [], at("11:20")).kind, "guest_inside");
  const gone = villa("V1", "11:00", null, { leaving: { bookingId: "x", guest: "Ann B.", at: at("11:00"), state: "left" } });
  assert.deepEqual(line([gone], [task("V1")], [wayan], "09:40"), ["V1 a 09:40-11:40"]);
});

test("the next step follows what stands in the way", () => {
  const step = (v: VillaDay, t: CleaningTask[], c: Cleaner[] = [wayan, ketut], now = "10:00", all: VillaDay[] = [v]) =>
    nextStep(v, t, planCleaning(all, t, c, clock(now)), at(now)).kind;
  const v = villa("V1", "11:00", "14:00");
  assert.equal(step(v, []), "not_planned");
  assert.equal(step({ ...v, cleaned: true }, []), "ready");
  assert.equal(step({ ...v, closed: true }, [task("V1")]), "closed");
  assert.equal(step(v, [task("V1")]), "give");
  assert.equal(step(v, [task("V1")], []), "no_cleaners");
  assert.equal(step(v, [task("V1", 120, { cleanerId: "a" })]), "on_time");
  assert.equal(step(v, [task("V1", 240, { cleanerId: "a" })]), "late");
  const wait = nextStep(v, [task("V1", 240, { cleanerId: "a" })], planCleaning([v], [task("V1", 240, { cleanerId: "a" })], [wayan], clock("10:00")), at("10:00"));
  assert.equal(wait.kind === "late" && wait.leaves && hm(wait.leaves), "11:00");
  assert.equal(step(v, [task("V1", 120, { cleanerId: "a", state: "blocked" })]), "stuck");
  assert.equal(step(v, [task("V1", 120, { cleanerId: "a", state: "check" })]), "check");
  const other = villa("V2", null, null);
  const busy = [task("V2", 240, { cleanerId: "a", state: "doing", startedAt: at("10:00") }), task("V1", 120, { cleanerId: "a" })];
  assert.equal(step(v, busy, [wayan, ketut], "10:00", [v, other]), "swap");
});

test("the free cleaner is offered first, the busy one is marked", () => {
  const villas = [villa("V1", "11:00", "14:00"), villa("V2", "11:00", "14:00"), villa("V3", "11:00")];
  const tasks = [task("V1", 120, { cleanerId: "a" }), task("V2"), task("V3", 180, { cleanerId: "a" })];
  const [best, other] = cleanerFits(villas, tasks, [wayan, ketut], clock("08:30"), "t-V2");
  assert.deepEqual([best.cleanerId, best.verdict, hm(best.start), best.villas], ["b", "free", "11:00", 0]);
  assert.deepEqual([other.cleanerId, other.verdict, other.late, other.villas, other.minutes], ["a", "late", 75, 2, 300]);
});

test("too many hours in one day is said, even when the clock allows it", () => {
  const villas = ["V1", "V2", "V3"].map((c) => villa(c));
  const tasks = [task("V1", 200, { cleanerId: "a" }), task("V2", 200, { cleanerId: "a" }), task("V3", 100)];
  assert.equal(cleanerFits(villas, tasks, [wayan], clock("08:00"), "t-V3")[0].verdict, "full");
});

test("an important villa put first moves the rest of the cleaner's day", () => {
  const villas = [villa("V1", "11:00", "14:00"), villa("V2", "11:00")];
  const tasks = [task("V1", 120, { cleanerId: "a" }), task("V2", 120)];
  const [fit] = cleanerFits(villas, tasks, [wayan], clock("08:30"), "t-V2");
  assert.deepEqual([hm(fit.start), hm(fit.first.start)], ["13:15", "11:00"]);
  assert.deepEqual(fit.first.moved.map((m) => [m.villaId, hm(m.from), hm(m.to), m.late]), [["V1", "11:00", "13:15", 75]]);
  // Once given that way, the plan really is that.
  assert.deepEqual(line(villas, [tasks[0], { ...tasks[1], cleanerId: "a", urgent: true }], [wayan]), ["V2 a 11:00-13:00", "V1 a 13:15-15:15"]);
});

test("the usual time needs three real cleanings", () => {
  assert.equal(usualMinutes([100, 110], 180), 180);
  assert.equal(usualMinutes([100, 112, 95, 3, 900], 180), 100);
});

const ruled = (now: string, more: Partial<NonNullable<DayClock["rules"]>> = {}): DayClock => ({ now: at(now), opens: at("08:00"), closes: at("16:00"), rules: { minutes: 420, visits: 4, way: () => 10, ...more } });

test("a full day stops there: a villa without a guest waits, one with a guest is cleaned all the same", () => {
  const villas = [villa("V1", "09:00"), villa("V2", "09:00"), villa("V3", "09:00"), villa("V4", "09:00", "16:00")];
  const tasks = villas.map((v) => task(v.villaId, 150));
  const slots = planCleaning(villas, tasks, [wayan], ruled("08:00"));
  const of = (id: string) => slots.find((s) => s.villaId === id)!;
  assert.deepEqual([of("V4").cleanerId, hm(of("V4").start), of("V4").late], ["a", "09:00", 0]);
  assert.deepEqual([of("V1").cleanerId, of("V1").noRoom], ["a", false]);
  assert.deepEqual([of("V2"), of("V3")].map((s) => [s.cleanerId, s.noRoom]), [[null, true], [null, true]]);
  assert.equal(nextStep(villas[1], tasks, slots, at("08:00")).kind, "no_room");
  assert.deepEqual(dayTrouble(villas, slots, ruled("08:00")).waiting.map((w) => w.villaId), ["V2", "V3"]);
});

test("guests in every villa: nobody is left out, and the day says who is late and who has too much", () => {
  const villas = ["V1", "V2", "V3"].map((c) => villa(c, "11:00", "14:00"));
  const tasks = villas.map((v) => task(v.villaId, 120));
  const slots = planCleaning(villas, tasks, [wayan, ketut], ruled("08:00", { visits: 1 }));
  assert.ok(slots.every((s) => s.cleanerId));
  const trouble = dayTrouble(villas, slots, ruled("08:00", { visits: 1 }));
  assert.equal(trouble.late.length, 1);
  assert.deepEqual(trouble.over.map((o) => o.why), ["full"]);
});

test("a day off: nothing new, and work already given is pointed out", () => {
  const v = villa("V1", "11:00");
  const resting = { ...wayan, off: true };
  assert.equal(planCleaning([v], [task("V1")], [resting, ketut], ruled("08:00"))[0].cleanerId, "b");
  assert.equal(planCleaning([v], [task("V1", 120, { cleanerId: "a" })], [resting, ketut], ruled("08:00"))[0].over, "off");
  assert.equal(cleanerFits([v], [task("V1")], [resting, ketut], ruled("08:00"), "t-V1").at(-1)!.verdict, "off");
});

test("a villa whose guest leaves after the next one comes is not the team's fault", () => {
  const v = villa("V1", "13:30", "14:00");
  const slots = planCleaning([v], [task("V1")], [wayan], ruled("08:00"));
  assert.equal(slots[0].late, 90);
  assert.deepEqual(dayTrouble([v], slots, ruled("08:00")).late, []);
});

test("a cleaning nobody finished on the phone does not fill the whole day", () => {
  const at = (iso: string) => new Date(iso).getTime();
  assert.equal(workedMinutes(at("2026-12-25T02:00:00Z"), at("2026-12-31T05:00:00Z"), 120), 120);
  assert.equal(workedMinutes(at("2026-12-31T02:00:00Z"), at("2026-12-31T04:30:00Z"), 120), 150);
});

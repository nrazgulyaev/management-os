import test from "node:test";
import assert from "node:assert/strict";
import { compressNights, covers, mergeRanges, retryDelayMs } from "@/lib/channel-manager/delivery/ranges";
import { ChannexTransport, channelFromOtaName, decimalToMinor, minorToDecimal } from "@/lib/channel-manager/delivery/channex";
import { TransportError } from "@/lib/channel-manager/delivery/transport";
import { channelNights } from "@/features/dynamic-pricing/quote-pure";

const r = (from: string, to: string) => ({ from, to });

test("overlapping and touching ranges merge, gaps stay", () => {
  assert.deepEqual(
    mergeRanges([r("2027-01-10", "2027-01-12"), r("2027-01-01", "2027-01-03"), r("2027-01-03", "2027-01-05"), r("2027-01-11", "2027-01-15")]),
    [r("2027-01-01", "2027-01-05"), r("2027-01-10", "2027-01-15")],
  );
  assert.equal(covers([r("2027-01-01", "2027-01-05")], r("2027-01-02", "2027-01-05")), true);
  assert.equal(covers([r("2027-01-01", "2027-01-05")], r("2027-01-04", "2027-01-06")), false);
});

test("equal neighbouring nights are one range, a missing night breaks it", () => {
  const nights = [["2027-02-27", 1], ["2027-02-28", 1], ["2027-03-01", 1], ["2027-03-03", 1], ["2027-03-04", 2]].map(([date, v]) => ({ date: date as string, v }));
  assert.deepEqual(compressNights(nights, (a, b) => a.v === b.v).map(({ from, to }) => [from, to]), [
    ["2027-02-27", "2027-03-02"],
    ["2027-03-03", "2027-03-04"],
    ["2027-03-04", "2027-03-05"],
  ]);
});

test("the pause grows to an hour and spreads by a fifth", () => {
  assert.equal(retryDelayMs(1, () => 0.5), 30_000);
  assert.equal(retryDelayMs(3, () => 0.5), 120_000);
  assert.equal(retryDelayMs(30, () => 0.5), 3_600_000);
  assert.equal(retryDelayMs(1, () => 0), 24_000);
  assert.equal(retryDelayMs(1, () => 1), 36_000);
});

test("money crosses the boundary without floating point", () => {
  for (const [minor, text] of [[0n, "0.00"], [5n, "0.05"], [12345n, "123.45"], [350_000_000_00n, "350000000.00"], [-150n, "-1.50"]] as const) {
    assert.equal(minorToDecimal(minor), text);
    assert.equal(decimalToMinor(text), minor);
  }
  assert.equal(decimalToMinor("10.005"), 1001n);
  assert.equal(decimalToMinor("7"), 700n);
  for (const bad of ["", null, "1,000.00", "1e5", "abc"]) assert.equal(decimalToMinor(bad), null);
});

test("platform names are recognised however they are written", () => {
  assert.equal(channelFromOtaName("Booking.com"), "booking_com");
  assert.equal(channelFromOtaName("AirBNB"), "airbnb");
  assert.equal(channelFromOtaName("Something new"), null);
});

test("requests carry the last night, not the day after, and errors say whether to try again", async () => {
  let sent: { values: Array<{ date_from: string; date_to: string }> } | null = null;
  const listing = { propertyId: "p", roomTypeId: "r" } as Parameters<ChannexTransport["pushAvailability"]>[0];
  const answer = (status: number, body: unknown, headers = {}) =>
    new ChannexTransport({
      apiKey: "k",
      environment: "staging",
      fetch: (async (_u: string, init: RequestInit) => {
        sent = JSON.parse(String(init.body));
        return new Response(JSON.stringify(body), { status, headers });
      }) as typeof fetch,
    }).pushAvailability(listing, [{ from: "2027-01-10", to: "2027-01-13", units: 0 }] as never);
  await answer(200, { data: [{ id: "t", type: "task" }], meta: { warnings: [] } });
  assert.equal(sent!.values[0].date_from, "2027-01-10");
  assert.equal(sent!.values[0].date_to, "2027-01-12");
  const failure = async (status: number, headers = {}) => {
    try {
      const out = await answer(status, { errors: { code: "x", title: "x" } }, headers);
      return out.ok ? "sent" : out;
    } catch (e) {
      assert.ok(e instanceof TransportError);
      return e;
    }
  };
  assert.notEqual(await failure(503), "sent");
  assert.notEqual(await failure(429, { "retry-after": "30" }), "sent");
});

test("nights for a platform: own markup, closed dates per platform, typed price wins", () => {
  const bundle = {
    ruleSet: { name: "Base", baseRateMinor: 10_000n, currency: "USD", minRateMinor: null, maxRateMinor: null },
    dayOfWeek: [], occupancy: [], minStay: [], closeOut: [],
    channels: [],
    stopSell: [{ id: "s", name: "s", startsOn: "2027-05-02", endsOn: "2027-05-02", channelKey: "airbnb", reason: "manual", status: "active" }],
  };
  const run = (channelKey: string, overrides: Record<string, bigint> = {}) =>
    channelNights({ from: "2027-05-01", to: "2027-05-04", today: "2027-01-01", channelKey, bundle: bundle as never, explain: true,
      settings: Object.fromEntries(Object.entries(overrides).map(([d, priceMinor]) => [d, { priceMinor, minStay: 5, closed: false, closedToArrival: true, closedToDeparture: false }])),
    });
  assert.deepEqual(run("airbnb").map((n) => n.closed), [false, true, false]);
  assert.deepEqual(run("booking_com").map((n) => n.closed), [false, false, false]);
  assert.equal(run("airbnb", { "2027-05-03": 7_000n })[2].priceMinor, 7_000n);
  assert.equal(run("airbnb").length, 3);
  const typed = run("airbnb", { "2027-05-03": 7_000n })[2];
  assert.deepEqual([typed.minStay, typed.closedToArrival, typed.closedToDeparture, typed.reason], [5, true, false, "Set by hand"]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agingBuckets,
  forecastGeometry,
  windowDelta,
} from "../src/lib/development/server/executive/dashboard-math";

test("forecastGeometry: positive series sits on a bottom zero line", () => {
  const g = forecastGeometry([0, 50], [100], 200, 100, 10, 0.5);
  assert.equal(g.zeroY, 100);
  assert.deepEqual(g.histPoints, [
    { x: 0, y: 100 },
    { x: 100, y: 55 },
  ]);
  assert.deepEqual(g.fcPoints, [{ x: 200, y: 10 }]);
  // forecast dash starts at the last history point
  assert.ok(g.fcLine.startsWith("M100 55"));
  // history-only spans the full width
  assert.equal(forecastGeometry([1, 2], [], 200, 100).histPoints[1].x, 200);
});

test("forecastGeometry: negative forecast dips below a mid zero line", () => {
  const g = forecastGeometry([100], [-100], 100, 100, 0);
  assert.equal(g.zeroY, 50);
  assert.equal(g.histPoints[0].y, 0);
  assert.equal(g.fcPoints[0].y, 100);
});

test("forecastGeometry: empty and forecast-only inputs are safe", () => {
  assert.equal(forecastGeometry([], [], 10, 10).histLine, "");
  const g = forecastGeometry([], [5, 10], 10, 10);
  assert.equal(g.histLine, "");
  assert.equal(g.fcPoints.length, 2);
  assert.equal(forecastGeometry([NaN, 3], [], 10, 10).histPoints.length, 2);
});

test("windowDelta: rounds, signs and guards", () => {
  assert.deepEqual(windowDelta([100, 90, 125]), { text: "+25%", tone: "up" });
  assert.deepEqual(windowDelta([200, 150]), { text: "-25%", tone: "down" });
  assert.deepEqual(windowDelta([100, 100.2]), { text: "0%", tone: "flat" });
  assert.equal(windowDelta([0, 10]), null);
  assert.equal(windowDelta([10]), null);
});

test("agingBuckets: keeps all five buckets incl. 61–90d", () => {
  const b = agingBuckets({ current: 50, days_1_30: 25, days_61_90: 25 });
  assert.deepEqual(
    b.map((x) => `${x.label}:${x.pct}`),
    ["Current:50", "1–30d:25", "31–60d:0", "61–90d:25", ">90d:0"],
  );
  assert.equal(agingBuckets({}).every((x) => x.pct === 0), true);
});

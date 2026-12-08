/**
 * Villa location — coordinate parsing (plain pair + Google Maps links),
 * key-free map URLs, and the edit wiring (quick-edit no longer wipes
 * columns it does not submit).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  formatCoordinates,
  googleMapsUrl,
  osmEmbedUrl,
  parseCoordinates,
  readCoordinates,
} from "../src/features/villas/geo";

test("parses a plain lat, lng pair in common spellings", () => {
  assert.deepEqual(parseCoordinates("-8.6500, 115.1300"), { lat: -8.65, lng: 115.13 });
  assert.deepEqual(parseCoordinates(" -8.65 115.13 "), { lat: -8.65, lng: 115.13 });
  assert.deepEqual(parseCoordinates("-8.6500;115.1300"), { lat: -8.65, lng: 115.13 });
  assert.deepEqual(parseCoordinates("-8.123456789, 115.1"), { lat: -8.123457, lng: 115.1 });
});

test("parses Google Maps links", () => {
  assert.deepEqual(
    parseCoordinates("https://www.google.com/maps/place/Villa/@-8.6478,115.1385,17z/data=!3m1"),
    { lat: -8.6478, lng: 115.1385 },
  );
  assert.deepEqual(
    parseCoordinates("https://www.google.com/maps/place/X/data=!4m6!3d-8.651!4d115.13!16s"),
    { lat: -8.651, lng: 115.13 },
  );
  assert.deepEqual(parseCoordinates("https://maps.google.com/?q=-8.7,115.2"), {
    lat: -8.7,
    lng: 115.2,
  });
});

test("empty clears, garbage and out-of-range are invalid", () => {
  assert.equal(parseCoordinates(""), null);
  assert.equal(parseCoordinates("   "), null);
  assert.equal(parseCoordinates(undefined), null);
  assert.equal(parseCoordinates("Canggu, Bali"), "invalid");
  assert.equal(parseCoordinates("95, 115"), "invalid");
  assert.equal(parseCoordinates("-8, 200"), "invalid");
  assert.equal(parseCoordinates("0, 0"), "invalid");
  assert.equal(parseCoordinates("https://maps.app.goo.gl/abc123"), "invalid");
});

test("readCoordinates is defensive about stored jsonb", () => {
  assert.deepEqual(readCoordinates({ lat: -8.65, lng: 115.13, source: "manual" }), {
    lat: -8.65,
    lng: 115.13,
  });
  assert.equal(readCoordinates(null), null);
  assert.equal(readCoordinates({ lat: "x", lng: 1 }), null);
  assert.equal(readCoordinates("nope"), null);
});

test("map URLs are key-free and centred on the point", () => {
  const c = { lat: -8.65, lng: 115.13 };
  const osm = osmEmbedUrl(c);
  assert.match(osm, /^https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?bbox=/);
  assert.match(osm, /marker=-8\.650000,115\.130000/);
  assert.doesNotMatch(osm, /key=/);
  assert.equal(
    googleMapsUrl(c),
    "https://www.google.com/maps/search/?api=1&query=-8.650000,115.130000",
  );
  assert.equal(formatCoordinates(c), "-8.650000, 115.130000");
  assert.equal(formatCoordinates(null), "");
});

test("update action only writes submitted columns (quick-edit can't wipe)", () => {
  const src = readFileSync("src/features/villas/actions.ts", "utf8");
  const update = src.slice(src.indexOf("export async function updateVillaAction"));
  for (const col of [
    "bathrooms",
    "builtAreaSqm",
    "landAreaSqm",
    "poolAreaSqm",
    "viewType",
    "currentNightlyRateUsd",
    "coordinates",
  ]) {
    assert.match(update, new RegExp(`formData\\.has\\("${col}"\\)`), col);
  }
});

test("form, schema and detail page are wired", () => {
  assert.match(readFileSync("src/features/villas/form.tsx", "utf8"), /name="coordinates"/);
  assert.match(readFileSync("src/features/villas/schema.ts", "utf8"), /coordinates:/);
  const detail = readFileSync("src/app/(dashboard)/dashboard/villas/[id]/page.tsx", "utf8");
  assert.match(detail, /osmEmbedUrl\(/);
  assert.match(detail, /googleDirectionsUrl\(/);
});

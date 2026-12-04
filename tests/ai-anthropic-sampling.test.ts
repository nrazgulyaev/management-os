/**
 * PLAT-8 (Stage 10.7 audit) — Claude models that reject sampling params.
 *
 * Opus 4.7+ returned "`temperature` is deprecated for this model." on every
 * tier-3 agent run (executive_business, qs_cost_analyst, tax_assistant,
 * procurement_analyst, construction_supervisor). The provider now sends
 * `temperature` only to legacy models that still accept it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { anthropicModelAcceptsSampling } from "../src/lib/ai/providers/anthropic-sampling";
import { tierToModel } from "../src/lib/ai/router/tier-rules";

test("legacy models still accept temperature", () => {
  for (const m of [
    "claude-haiku-4-5",
    "claude-haiku-4-5-20251001",
    "claude-sonnet-4-6",
    "claude-opus-4-6",
    "claude-sonnet-4-5",
    "claude-sonnet-4-5-20250929",
    "claude-opus-4-5-20251101",
    "claude-opus-4-1",
    "claude-opus-4-20250514",
    "claude-sonnet-4-20250514",
    "claude-3-5-haiku-latest",
    "claude-3-7-sonnet-20250219",
  ]) {
    assert.equal(anthropicModelAcceptsSampling(m), true, m);
  }
});

test("current models reject temperature (no sampling params sent)", () => {
  for (const m of [
    "claude-opus-4-7",
    "claude-opus-4-8",
    "claude-opus-5",
    "claude-opus-5-5",
    "claude-sonnet-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "claude-fable-5-1",
    "claude-mythos-5-2",
    "some-future-model",
  ]) {
    assert.equal(anthropicModelAcceptsSampling(m), false, m);
  }
});

test("every Anthropic tier model is classified correctly", () => {
  // Tier 1/2 keep their sampling behaviour; tier 3 (Opus 4.7) must not get temperature.
  assert.equal(anthropicModelAcceptsSampling(tierToModel(1, "anthropic")), true);
  assert.equal(anthropicModelAcceptsSampling(tierToModel(2, "anthropic")), true);
  assert.equal(anthropicModelAcceptsSampling(tierToModel(3, "anthropic")), false);
});

test("provider only puts temperature in the payload when the model accepts it", () => {
  const src = readFileSync("src/lib/ai/providers/anthropic.ts", "utf8");
  assert.match(src, /anthropicModelAcceptsSampling\(model\)/);
  assert.match(src, /if \(temperature !== undefined\) payload\.temperature = temperature;/);
  assert.doesNotMatch(src, /max_tokens: maxTokens,\s*temperature,/);
});

test("failed runs are logged under the requested model, not the provider default", () => {
  const src = readFileSync("src/lib/ai/execute.ts", "utf8");
  assert.match(src, /model: resolvedModel \?\? provider\.defaultModel,/);
});

test("default model is no longer the retired claude-3-5-haiku", () => {
  const src = readFileSync("src/lib/env.ts", "utf8");
  assert.doesNotMatch(src, /\|\| "claude-3-5-haiku-latest"/);
  assert.match(src, /\|\| "claude-haiku-4-5"/);
});

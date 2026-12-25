/**
 * Stage 10.7 Phase 3 #4 — design-system tokens: AA contrast, defined
 * variables, mobile headings, table target size.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const tokens = readFileSync("src/styles/tokens.css", "utf8");

function lum(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

function block(selectorStart: string): Record<string, string> {
  const i = tokens.indexOf(selectorStart);
  assert.ok(i >= 0, selectorStart);
  const body = tokens.slice(tokens.indexOf("{", i) + 1, tokens.indexOf("}", i));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1], m[2]]));
}

test("muted ink + status text tokens meet WCAG AA (4.5:1) on their theme backgrounds", () => {
  const themes: [string, string[]][] = [
    [':root[data-product="management"]', ["cream", "paper"]],
    [':root[data-product="development"] {', ["bg", "panel"]],
    [':root[data-product="subscription"]', ["paper"]],
  ];
  for (const [sel, bgs] of themes) {
    const t = block(sel);
    for (const ink of ["ink-2", "ink-3", "ink-4", "ok", "warn"]) {
      if (!t[ink]) continue;
      for (const bg of bgs) {
        if (!t[bg]) continue;
        assert.ok(ratio(t[ink], t[bg]) >= 4.5, `${sel} ${ink} ${t[ink]} on ${bg} ${t[bg]} = ${ratio(t[ink], t[bg]).toFixed(2)}`);
      }
    }
  }
  assert.ok(ratio("#C43400", "#F1ECE0") >= 4.5, "amber-ink on dev bg");
});

test("every var(--x) used without a fallback in component CSS is defined somewhere", () => {
  const dir = "src/styles/components";
  const css = [tokens, readFileSync("src/styles/theme-v2.css", "utf8"), ...readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8"))].join("\n");
  const defined = new Set([...css.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/var\((--[a-zA-Z0-9-]+)\s*\)/g)].map((m) => m[1]));
  const allowed = (v: string) => v.startsWith("--font-") || v.startsWith("--doc-"); // next/font + /design docs page
  const missing = [...used].filter((v) => !defined.has(v) && !allowed(v));
  assert.deepEqual(missing, []);
  assert.match(tokens, /--inverted-fg: var\(--paper, #FFFCF7\);/);
});

test("amber is never used as text colour directly (use --amber-ink)", () => {
  const dir = "src/styles/components";
  for (const f of readdirSync(dir)) {
    assert.doesNotMatch(readFileSync(join(dir, f), "utf8"), /(?<![-\w])color:\s*var\(--amber\)/, f);
  }
});

test("mobile: page headers / SectionHeading wrap instead of one-word-per-line; table targets ≥ 24px", () => {
  const detail = readFileSync("src/styles/components/detail.css", "utf8");
  assert.match(detail, /\.page-header \.left \{ flex: 1 1 280px; min-width: min\(100%, 280px\); \}/);
  const prim = readFileSync("src/components/dashboard/primitives.tsx", "utf8");
  assert.match(prim, /flex flex-wrap items-end gap-\[18px\]/);
  assert.match(prim, /text-\[clamp\(28px,7vw,42px\)\]/);
  assert.match(readFileSync("src/styles/components/a11y.css", "utf8"), /table\.data td a,[\s\S]*min-height: 24px;/);
});

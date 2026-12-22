import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeHex,
  contrastRatio,
  ensureAccessibleAccent,
  accentCssVars,
  validateBranding,
  validateLogoFile,
  brandFromRow,
  defaultBrand,
  brandEmailBodies,
  footerLines,
  AA_NORMAL,
} from "../src/lib/branding/branding-pure";
import { describePlatformBilling } from "../src/lib/billing/platform-billing-state-pure";

test("normalizeHex accepts #rrggbb, rrggbb and #rgb; rejects junk", () => {
  assert.equal(normalizeHex("#0E3B2E"), "#0e3b2e");
  assert.equal(normalizeHex("0e3b2e"), "#0e3b2e");
  assert.equal(normalizeHex("#abc"), "#aabbcc");
  for (const bad of ["", "red", "#12345", "#gggggg", "url(x)", "#fff;}body{", null, undefined]) {
    assert.equal(normalizeHex(bad as string), null, String(bad));
  }
});

test("contrastRatio matches WCAG reference values", () => {
  assert.equal(Math.round(contrastRatio("#000000", "#ffffff") * 10) / 10, 21);
  assert.equal(contrastRatio("#ffffff", "#ffffff"), 1);
  // #767676 on white is the canonical ~4.54:1 AA boundary
  const r = contrastRatio("#767676", "#ffffff");
  assert.ok(r > 4.5 && r < 4.6, String(r));
});

test("dark accents pass unchanged; light accents are darkened to AA", () => {
  const dark = ensureAccessibleAccent("#0e3b2e")!;
  assert.equal(dark.adjusted, false);
  assert.equal(dark.hex, "#0e3b2e");
  for (const light of ["#ffff00", "#ffd966", "#f0f0f0", "#ffffff", "#7fffd4"]) {
    const r = ensureAccessibleAccent(light)!;
    assert.equal(r.adjusted, true, light);
    assert.ok(contrastRatio(r.hex, "#ffffff") >= AA_NORMAL, `${light} -> ${r.hex}`);
  }
  assert.equal(ensureAccessibleAccent("nope"), null);
});

test("accentCssVars is empty for invalid, AA-safe for light input", () => {
  assert.deepEqual(accentCssVars("zzz"), {});
  assert.deepEqual(accentCssVars(null), {});
  const v = accentCssVars("#ffff00");
  assert.ok(contrastRatio(v["--accent"], "#ffffff") >= AA_NORMAL);
  assert.equal(v["--accent-contrast"], "#ffffff");
  for (const val of Object.values(v)) assert.match(val, /^#[0-9a-f]{6}$/);
});

test("validateBranding: ok path, adjustments, rejections, sanitising", () => {
  const ok = validateBranding({ displayName: "  Bali <b>Villas</b> ", accentHex: "#ffd966", supportEmail: "help@bali.test", supportPhone: "+62 812 3456", legalName: "PT Bali", showPoweredBy: false });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.displayName, "Bali bVillas/b");
    assert.ok(ok.value.accentAdjustedFrom);
    assert.equal(ok.value.showPoweredBy, false);
  }
  const bad = validateBranding({ displayName: "x", accentHex: "blue", supportEmail: "no-at", supportPhone: "abc" });
  assert.ok(!bad.ok);
  if (!bad.ok) assert.deepEqual(Object.keys(bad.errors).sort(), ["accentHex", "displayName", "supportEmail", "supportPhone"]);
  const blank = validateBranding({});
  assert.ok(blank.ok);
  if (blank.ok) assert.equal(blank.value.showPoweredBy, true);
});

test("validateLogoFile enforces type and size", () => {
  assert.equal(validateLogoFile({ type: "image/png", size: 1000 }), null);
  assert.ok(validateLogoFile({ type: "image/svg+xml", size: 1000 }));
  assert.ok(validateLogoFile({ type: "image/png", size: 3 * 1024 * 1024 }));
  assert.ok(validateLogoFile({ type: "image/png", size: 0 }));
});

test("brandFromRow: no row = default look; https-only logo; accent made AA", () => {
  const d = brandFromRow(null);
  assert.deepEqual(d, defaultBrand());
  assert.equal(d.isCustom, false);
  const b = brandFromRow({ displayName: "Acme", logoUrl: "javascript:alert(1)", logoMime: "image/png", accentHex: "#ffff00", supportEmail: null, supportPhone: null, legalName: "Acme Ltd", showPoweredBy: true });
  assert.equal(b.isCustom, true);
  assert.equal(b.logoUrl, null);
  assert.ok(contrastRatio(b.accentHex!, "#ffffff") >= AA_NORMAL);
});

test("email wrapper escapes values and adds footer; powered-by toggle", () => {
  const brand = brandFromRow({ displayName: 'A"cme <x>', logoUrl: "https://cdn.test/l.png", logoMime: "image/png", accentHex: "#0e3b2e", supportEmail: "s@a.test", supportPhone: null, legalName: "Acme Ltd", showPoweredBy: true });
  const { html, text } = brandEmailBodies(brand, "<p>Hi</p>", "Hi");
  assert.ok(html.includes("<p>Hi</p>") && html.includes("Acme Ltd") && html.includes("Powered by Arconique"));
  assert.ok(!html.includes('A"cme <x>'));
  assert.ok(text.includes("Support: s@a.test"));
  const off = footerLines({ ...brand, showPoweredBy: false });
  assert.ok(!off.includes("Powered by Arconique"));
});

test("platform billing band is honest about config state", () => {
  const off = describePlatformBilling({ checkoutKeys: false, webhookSecret: false, pricedPackagings: 0, publicPackagings: 12, pspOrgs: 0 });
  assert.equal(off.tone, "off");
  const partial = describePlatformBilling({ checkoutKeys: true, webhookSecret: false, pricedPackagings: 0, publicPackagings: 12, pspOrgs: 0 });
  assert.equal(partial.tone, "partial");
  assert.match(partial.detail, /STRIPE_BILLING_WEBHOOK_SECRET/);
  const live = describePlatformBilling({ checkoutKeys: true, webhookSecret: true, pricedPackagings: 6, publicPackagings: 12, pspOrgs: 1 });
  assert.equal(live.tone, "live");
});

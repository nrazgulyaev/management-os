/**
 * Stage 10.6 / Phase 10.6.B.4.3 — Modal-First migration PR 3.
 *
 * villa-guides/wifi migration. Demonstrates the helper works for forms
 * that use the non-redirect success pattern (action returns
 * `{ok: true, wifiId}`, form does router.push() in useEffect) — adapted
 * to call onSuccess instead of router.push when in modal mode.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE =
  typeof __dirname !== "undefined"
    ? __dirname
    : dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), "utf8");
}

const FORMS = "src/components/villa-guides/guide-forms.tsx";
const WIFI_PAGE = "src/app/(dashboard)/dashboard/villa-guides/wifi/page.tsx";

test("10.6.B.4.3 — Wi-Fi is added and changed in a window on the list page", () => {
  const src = read(FORMS);
  assert.match(src, /export function WifiButton[\s\S]{0,300}<FormButton/);
  assert.match(src, /send\(upsertWifiAction,/);
});

test("10.6.B.4.3 — a saved password is never sent to the page", () => {
  assert.match(read(FORMS), /displayPassword: "",/);
  assert.doesNotMatch(read(WIFI_PAGE), /displayPassword|ciphertext\b/);
});

test("10.6.B.4.3 — the Wi-Fi list opens the window itself, with no link to /new", () => {
  const src = read(WIFI_PAGE);
  assert.match(src, /<WifiButton places=\{places\}/);
  assert.doesNotMatch(src, /villa-guides\/wifi\/new/);
});

test("10.6.B.4.3 — an old link to /dashboard/villa-guides/wifi/new still opens the window", () => {
  assert.match(read("next.config.mjs"), /source: "\/dashboard\/villa-guides\/wifi\/new", destination: "\/dashboard\/villa-guides\/wifi\?add=1"/);
});

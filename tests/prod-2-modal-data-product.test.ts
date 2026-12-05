/**
 * PROD-2 (Stage 10.7 audit) — ui/modal dialogs were invisible on
 * app.arconique.com because <html> carried no data-product there, and the
 * portalled `.modal` is only positioned under `[data-product] .modal`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { uiProductForPath } from "../src/features/auth/ui-product-pure";

test("app paths map to the product their shell declares", () => {
  assert.equal(uiProductForPath("/development-os"), "development");
  assert.equal(uiProductForPath("/development-os/cabinets/qs/import"), "development");
  assert.equal(uiProductForPath("/investor-portal/wallet"), "development");
  assert.equal(uiProductForPath("/dashboard"), "management");
  assert.equal(uiProductForPath("/dashboard/bookings/abc"), "management");
  assert.equal(uiProductForPath("/buyer-portal"), "management");
  assert.equal(uiProductForPath("/owner/statements"), "management");
});

test("non-app paths and look-alike prefixes get no product", () => {
  for (const p of ["/", "/login", "/platform", "/platform/orgs", "/dashboards", "/owners", "/development-osx", "/api/cron/x"]) {
    assert.equal(uiProductForPath(p), null, p);
  }
});

test("middleware stamps x-product on reserved (app.*) and tenant hosts, never on /api", () => {
  const s = readFileSync("src/middleware.ts", "utf8");
  assert.match(s, /const pathUiProduct = isApiRoute \? null : uiProductForPath\(pathname\);/);
  const reserved = s.slice(s.indexOf("if (RESERVED_SUBDOMAINS.has(firstLabel))"));
  assert.match(reserved.slice(0, 300), /response\.headers\.set\("x-product", pathUiProduct\)/);
  const tenant = s.slice(s.indexOf("const tenantSlug = extractTenantSlug(hostname);"));
  assert.match(tenant.slice(0, 400), /response\.headers\.set\("x-product", pathUiProduct\)/);
});

test("root layout honours management + development from x-product", () => {
  const s = readFileSync("src/app/layout.tsx", "utf8");
  assert.match(s, /product === "management" \|\|\s*product === "development"/);
  assert.match(s, /data-product=\{dataProduct \?\? undefined\}/);
});

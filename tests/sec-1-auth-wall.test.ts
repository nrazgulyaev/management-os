/**
 * SEC-1 / SEC-3 (Stage 10.7 audit) — auth wall.
 *
 * Before: anonymous `curl` of /dashboard and /development-os returned the
 * internal org's KPIs, villas, guests and investors (enforceProductAccess
 * passed anonymous visitors through; requireOrgId() fell back to
 * ARCONIQUE_DEFAULT). Investor/owner portal logins could also read them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  hasSupabaseSessionCookie,
  isProtectedAppPath,
  loginRedirectPath,
  safeNextPath,
} from "../src/features/auth/session-gate-pure";

test("protected prefixes cover the internal apps only", () => {
  for (const p of ["/dashboard", "/dashboard/guests", "/development-os", "/development-os/investors", "/platform", "/platform/users"]) {
    assert.equal(isProtectedAppPath(p), true, p);
  }
  for (const p of ["/", "/login", "/signup", "/pricing", "/owner", "/investor-portal", "/stay/demo", "/field", "/api/health", "/dashboards", "/platformer", "/development-osx"]) {
    assert.equal(isProtectedAppPath(p), false, p);
  }
});

test("Supabase session cookie detection (plain + chunked)", () => {
  assert.equal(hasSupabaseSessionCookie(["sb-guxyietjobtmcwfbxxkc-auth-token"]), true);
  assert.equal(hasSupabaseSessionCookie(["sb-guxyietjobtmcwfbxxkc-auth-token.0", "sb-guxyietjobtmcwfbxxkc-auth-token.1"]), true);
  assert.equal(hasSupabaseSessionCookie([]), false);
  assert.equal(hasSupabaseSessionCookie(["_ga", "sb-guxyietjobtmcwfbxxkc-auth-token-code-verifier", "theme"]), false);
});

test("safeNextPath only allows same-origin app paths", () => {
  assert.equal(safeNextPath("/platform"), "/platform");
  assert.equal(safeNextPath("/dashboard/bookings?status=all"), "/dashboard/bookings?status=all");
  for (const bad of [undefined, null, 42, "", "platform", "//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)", "/login", "/login?next=/x", "/login/mfa", "/x\u0000y", "/" + "a".repeat(3000)]) {
    assert.equal(safeNextPath(bad), null, String(bad).slice(0, 40));
  }
});

test("loginRedirectPath encodes the destination", () => {
  assert.equal(loginRedirectPath("/platform"), "/login?next=%2Fplatform");
  assert.equal(loginRedirectPath("/dashboard/bookings", "?status=all"), "/login?next=%2Fdashboard%2Fbookings%3Fstatus%3Dall");
});

test("middleware redirects anonymous requests to protected paths before any routing", () => {
  const src = readFileSync("src/middleware.ts", "utf8");
  const gate = src.indexOf("isProtectedAppPath(pathname)");
  const layer1 = src.indexOf("detectProductSubdomain(hostname)");
  assert.ok(gate > 0, "auth gate present");
  assert.ok(gate < layer1, "auth gate runs before product-subdomain routing");
  assert.match(src, /hasSupabaseSessionCookie\(request\.cookies\.getAll\(\)\.map\(\(c\) => c\.name\)\)/);
  assert.match(src, /loginRedirectPath\(pathname, request\.nextUrl\.search\)/);
});

test("enforceProductAccess no longer lets anonymous or portal-only users through", () => {
  const src = readFileSync("src/features/auth/products-access.ts", "utf8");
  assert.doesNotMatch(src, /if \(!ctx\.appUser\) return;/);
  assert.match(src, /redirect\("\/login"\)/);
  assert.match(src, /reason=no_account/);
  assert.match(src, /reason=no_staff_role/);
  assert.match(src, /hasActiveCabinetRole\(ctx\.appUser\.id\)/);
});

test("login honours a validated ?next= destination", () => {
  const action = readFileSync("src/features/auth/actions.ts", "utf8");
  assert.match(action, /const nextPath = safeNextPath\(parsed\.data\.next\);/);
  const form = readFileSync("src/app/(auth)/login/form.tsx", "utf8");
  assert.match(form, /name="next"/);
  const page = readFileSync("src/app/(auth)/login/page.tsx", "utf8");
  assert.match(page, /next=\{safeNextPath\(sp\.next\) \?\? undefined\}/);
});

test("statement PDF route requires a staff session", () => {
  const src = readFileSync("src/app/api/finance/statements/[id]/pdf/route.ts", "utf8");
  const guard = src.indexOf("currentUserIsStaff()");
  const org = src.indexOf("await requireOrgId()");
  assert.ok(guard > 0 && guard < org, "staff check runs before requireOrgId()");
  assert.match(src, /status: 401/);
});

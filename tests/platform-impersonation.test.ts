/**
 * Stage 10.7 Phase 4 #6 — read-only "View as customer" + restricted
 * platform-support tier. Security code: every FAIL-CLOSED branch is pinned.
 *
 * Covers the pure cores the server wiring calls:
 *   token-pure.ts   signed cookie (forged / tampered / expired / over-TTL)
 *   resolve-pure.ts the per-request decision (non-admin forged cookie → own
 *                   org, expired → own org, admin → target org, allowlist
 *                   revoked → own org, ended session → own org)
 *   middleware.ts   the central HARD WRITE-BLOCK (every server action / API
 *                   mutation is a non-GET) incl. the exit exemption
 *   tiers           admin vs support allowlists (fail-closed)
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

import {
  IMPERSONATION_COOKIE,
  IMPERSONATION_EXIT_PATH,
  IMPERSONATION_MAX_TTL_SECONDS,
  isImpersonationWriteBlocked,
  signImpersonationToken,
  verifyImpersonationToken,
  type ImpersonationTokenPayload,
} from "../src/features/impersonation/token-pure";
import {
  ImpersonationReadOnlyError,
  assertWritableContext,
  overlayImpersonation,
  resolveImpersonation,
  type ImpersonationSessionRow,
} from "../src/features/impersonation/resolve-pure";
import { platformTierIn } from "../src/features/auth/require-super-admin-pure";
import type { CurrentUserContext } from "../src/features/auth/permission-matrix";

const SECRET = "x".repeat(40);
const OTHER_SECRET = "y".repeat(40);
const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const OWN_ORG = "22222222-2222-4222-8222-222222222222";
const TARGET_ORG = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "44444444-4444-4444-8444-444444444444";
const ADMIN_EMAIL = "ops@arconique.com";
const SUPPORT_EMAIL = "help@arconique.com";
const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);

function payload(over: Partial<ImpersonationTokenPayload> = {}): ImpersonationTokenPayload {
  const iat = Math.floor(NOW / 1000);
  return {
    v: 1,
    sid: SESSION_ID,
    aid: ADMIN_ID,
    oid: TARGET_ORG,
    oc: "TARGET",
    em: ADMIN_EMAIL,
    iat,
    exp: iat + 3600,
    ...over,
  };
}

function baseCtx(over: Partial<CurrentUserContext> = {}, email = ADMIN_EMAIL): CurrentUserContext {
  return {
    mode: "live",
    appUser: {
      id: ADMIN_ID,
      email,
      fullName: "Op",
      status: "active",
      organizationId: OWN_ORG,
    },
    roles: ["super_admin"],
    isInternal: true,
    isSuperAdmin: true,
    ...over,
  };
}

const liveSession: ImpersonationSessionRow = {
  id: SESSION_ID,
  adminUserId: ADMIN_ID,
  organizationId: TARGET_ORG,
  endedAt: null,
  expiresAt: new Date(NOW + 30 * 60_000),
};

async function resolve(over: {
  token?: string | null;
  base?: CurrentUserContext;
  enabled?: boolean;
  secret?: string | null;
  admin?: string | null;
  support?: string | null;
  session?: ImpersonationSessionRow | null;
  nowMs?: number;
}) {
  const token =
    over.token === undefined ? await signImpersonationToken(payload(), SECRET) : over.token;
  return resolveImpersonation({
    enabled: over.enabled ?? true,
    secret: over.secret === undefined ? SECRET : over.secret,
    token,
    base: over.base ?? baseCtx(),
    adminEmailsRaw: over.admin === undefined ? ADMIN_EMAIL : over.admin,
    supportEmailsRaw: over.support === undefined ? SUPPORT_EMAIL : over.support,
    loadSession: async () => (over.session === undefined ? liveSession : over.session),
    nowMs: over.nowMs ?? NOW,
  });
}

// ---------------------------------------------------------------------------
// token
// ---------------------------------------------------------------------------

test("token: round-trips and rejects wrong secret / tamper / garbage", async () => {
  const t = await signImpersonationToken(payload(), SECRET);
  const ok = await verifyImpersonationToken(t, SECRET, NOW);
  assert.equal(ok?.oid, TARGET_ORG);
  assert.equal(await verifyImpersonationToken(t, OTHER_SECRET, NOW), null);
  assert.equal(await verifyImpersonationToken(t, null, NOW), null);
  assert.equal(await verifyImpersonationToken(t, "short", NOW), null);
  assert.equal(await verifyImpersonationToken("", SECRET, NOW), null);
  assert.equal(await verifyImpersonationToken("a.b.c", SECRET, NOW), null);
  assert.equal(await verifyImpersonationToken("not-a-token", SECRET, NOW), null);
  // Re-target attack: swap the org in the payload, keep the old signature.
  const [body, sig] = t.split(".");
  const forgedBody = Buffer.from(
    JSON.stringify({ ...payload(), oid: "99999999-9999-4999-8999-999999999999" }),
  ).toString("base64url");
  assert.notEqual(forgedBody, body);
  assert.equal(await verifyImpersonationToken(`${forgedBody}.${sig}`, SECRET, NOW), null);
  // Old plain-JSON cookie format (pre-signing scaffold) is not a valid token.
  assert.equal(
    await verifyImpersonationToken(
      JSON.stringify({ asOrgCode: "X", byOperatorEmail: "a@b.c", startedAt: NOW }),
      SECRET,
      NOW,
    ),
    null,
  );
});

test("token: expired, over-long TTL and future-dated tokens are rejected", async () => {
  const expired = await signImpersonationToken(
    payload({ iat: Math.floor(NOW / 1000) - 7200, exp: Math.floor(NOW / 1000) - 3600 }),
    SECRET,
  );
  assert.equal(await verifyImpersonationToken(expired, SECRET, NOW), null);

  const iat = Math.floor(NOW / 1000);
  const long = await signImpersonationToken(
    payload({ iat, exp: iat + IMPERSONATION_MAX_TTL_SECONDS + 1 }),
    SECRET,
  );
  assert.equal(await verifyImpersonationToken(long, SECRET, NOW), null);

  const future = await signImpersonationToken(
    payload({ iat: iat + 3600, exp: iat + 3600 + 600 }),
    SECRET,
  );
  assert.equal(await verifyImpersonationToken(future, SECRET, NOW), null);

  await assert.rejects(() => signImpersonationToken(payload(), "short"));
});

// ---------------------------------------------------------------------------
// resolver
// ---------------------------------------------------------------------------

test("admin with valid session → target org (overlay swaps org, marks read-only)", async () => {
  const active = await resolve({});
  assert.ok(active);
  assert.equal(active.organizationId, TARGET_ORG);
  assert.equal(active.tier, "admin");
  const ctx = overlayImpersonation(baseCtx(), active);
  assert.equal(ctx.appUser?.organizationId, TARGET_ORG);
  assert.equal(ctx.appUser?.id, ADMIN_ID); // identity stays the operator
  assert.equal(ctx.impersonation?.readOnly, true);
  // no active → untouched own org
  const own = overlayImpersonation(baseCtx(), null);
  assert.equal(own.appUser?.organizationId, OWN_ORG);
  assert.equal(own.impersonation, undefined);
});

test("support tier with valid session → target org, tier=support", async () => {
  const token = await signImpersonationToken(payload({ em: SUPPORT_EMAIL }), SECRET);
  const active = await resolve({ token, base: baseCtx({}, SUPPORT_EMAIL) });
  assert.equal(active?.tier, "support");
  assert.equal(active?.organizationId, TARGET_ORG);
});

test("non-admin presenting a FORGED / stolen cookie → own org (ignored)", async () => {
  // Valid signature (e.g. leaked token) but the logged-in user is a tenant
  // admin who holds super_admin and is on NO allowlist.
  const tenantAdmin = baseCtx({}, "boss@tenant.com");
  assert.equal(await resolve({ base: tenantAdmin }), null);
  // Not even super_admin.
  assert.equal(
    await resolve({ base: baseCtx({ isSuperAdmin: false, roles: [] }) }),
    null,
  );
  // Wrong operator: token minted for ADMIN_ID, presented by another user.
  const other = baseCtx();
  other.appUser = { ...other.appUser!, id: "55555555-5555-4555-8555-555555555555" };
  assert.equal(await resolve({ base: other }), null);
  // Token signed with a different secret (truly forged).
  const forged = await signImpersonationToken(payload(), OTHER_SECRET);
  assert.equal(await resolve({ token: forged }), null);
  // Anonymous / demo.
  assert.equal(await resolve({ base: baseCtx({ appUser: null }) }), null);
  assert.equal(await resolve({ base: baseCtx({ mode: "demo" }) }), null);
});

test("expired cookie / ended session / expired session → own org", async () => {
  const iat = Math.floor(NOW / 1000);
  const expired = await signImpersonationToken(
    payload({ iat: iat - 7200, exp: iat - 3600 }),
    SECRET,
  );
  assert.equal(await resolve({ token: expired }), null);
  assert.equal(await resolve({ session: { ...liveSession, endedAt: new Date(NOW - 1000) } }), null);
  assert.equal(
    await resolve({ session: { ...liveSession, expiresAt: new Date(NOW - 1) } }),
    null,
  );
  assert.equal(await resolve({ session: null }), null);
  // Session row pointing at a different org / operator than the token.
  assert.equal(
    await resolve({ session: { ...liveSession, organizationId: OWN_ORG } }),
    null,
  );
  assert.equal(
    await resolve({
      session: { ...liveSession, adminUserId: "66666666-6666-4666-8666-666666666666" },
    }),
    null,
  );
});

test("fail-closed: flag off / no secret / no cookie / allowlists revoked or unset", async () => {
  assert.equal(await resolve({ enabled: false }), null);
  assert.equal(await resolve({ secret: null }), null);
  assert.equal(await resolve({ token: null }), null);
  assert.equal(await resolve({ token: "" }), null);
  // Allowlist re-checked every request: removing the operator kills the session.
  assert.equal(await resolve({ admin: null, support: null }), null);
  assert.equal(await resolve({ admin: "someone@else.com", support: "" }), null);
});

// ---------------------------------------------------------------------------
// support tier
// ---------------------------------------------------------------------------

test("tiers: admin wins, support restricted, both unset = nobody (fail-closed)", () => {
  assert.equal(platformTierIn(ADMIN_EMAIL, ADMIN_EMAIL, SUPPORT_EMAIL), "admin");
  assert.equal(platformTierIn(SUPPORT_EMAIL, ADMIN_EMAIL, SUPPORT_EMAIL), "support");
  assert.equal(platformTierIn(" Help@Arconique.COM ", ADMIN_EMAIL, SUPPORT_EMAIL), "support");
  assert.equal(platformTierIn(ADMIN_EMAIL, ADMIN_EMAIL, ADMIN_EMAIL), "admin");
  assert.equal(platformTierIn("rando@x.com", ADMIN_EMAIL, SUPPORT_EMAIL), null);
  for (const raw of [undefined, null, "", "  ", ","]) {
    assert.equal(platformTierIn(ADMIN_EMAIL, raw, raw), null);
    assert.equal(platformTierIn(null, ADMIN_EMAIL, SUPPORT_EMAIL), null);
  }
});

test("support tier cannot satisfy the admin gate (requireSuperAdmin is admin-only)", async () => {
  // requireSuperAdmin() = isPlatformAdminEmail(email) — an admin-allowlist check.
  const { isPlatformAdminEmailIn } = await import(
    "../src/features/auth/require-super-admin-pure"
  );
  assert.equal(isPlatformAdminEmailIn(SUPPORT_EMAIL, ADMIN_EMAIL), false);
});

// ---------------------------------------------------------------------------
// write block
// ---------------------------------------------------------------------------

test("assertWritableContext refuses only while impersonating", async () => {
  const active = await resolve({});
  const impersonated = overlayImpersonation(baseCtx(), active);
  assert.throws(() => assertWritableContext(impersonated), ImpersonationReadOnlyError);
  assert.doesNotThrow(() => assertWritableContext(baseCtx()));
});

test("write-block decision: non-GET refused, GET + exit path allowed", () => {
  assert.equal(isImpersonationWriteBlocked("POST", "/dashboard/x", true), true);
  assert.equal(isImpersonationWriteBlocked("PUT", "/api/v1/x", true), true);
  assert.equal(isImpersonationWriteBlocked("PATCH", "/api/v1/x", true), true);
  assert.equal(isImpersonationWriteBlocked("DELETE", "/api/v1/x", true), true);
  assert.equal(isImpersonationWriteBlocked("GET", "/dashboard", true), false);
  assert.equal(isImpersonationWriteBlocked("HEAD", "/dashboard", true), false);
  assert.equal(isImpersonationWriteBlocked("POST", IMPERSONATION_EXIT_PATH, true), false);
  assert.equal(isImpersonationWriteBlocked("POST", "/dashboard/x", false), false);
});

// ---------------------------------------------------------------------------
// middleware (central choke point for every server action / API mutation)
// ---------------------------------------------------------------------------

let middleware: typeof import("../src/middleware").middleware;
before(async () => {
  process.env.PLATFORM_IMPERSONATION_ENABLED = "1";
  process.env.SECURITY_ENCRYPTION_SECRET = SECRET;
  ({ middleware } = await import("../src/middleware"));
});

function req(method: string, path: string, cookie?: string, headers: Record<string, string> = {}) {
  const h = new Headers({ host: "localhost:3000", ...headers });
  if (cookie) h.set("cookie", `${IMPERSONATION_COOKIE}=${cookie}`);
  return new NextRequest(`http://localhost:3000${path}`, { method, headers: h });
}

test("middleware: server action (POST + Next-Action) with a valid session cookie → 403", async () => {
  const live = await signImpersonationToken(
    payload({ iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 1800 }),
    SECRET,
  );
  const res = await middleware(
    req("POST", "/dashboard/bookings", live, { "next-action": "abc123" }),
  );
  assert.equal(res.status, 403);
  const body = (await res.json()) as { code: string };
  assert.equal(body.code, "IMPERSONATION_READ_ONLY");
  for (const method of ["PUT", "PATCH", "DELETE"]) {
    assert.equal((await middleware(req(method, "/api/v1/things", live))).status, 403);
  }
});

test("middleware: GET, exit endpoint, forged cookie, no cookie → not blocked", async () => {
  const live = await signImpersonationToken(
    payload({ iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 1800 }),
    SECRET,
  );
  assert.notEqual((await middleware(req("GET", "/dashboard", live))).status, 403);
  assert.notEqual((await middleware(req("POST", IMPERSONATION_EXIT_PATH, live))).status, 403);
  const forged = await signImpersonationToken(
    payload({ iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 1800 }),
    OTHER_SECRET,
  );
  assert.notEqual((await middleware(req("POST", "/api/v1/things", forged))).status, 403);
  assert.notEqual((await middleware(req("POST", "/api/v1/things"))).status, 403);
  assert.notEqual((await middleware(req("POST", "/api/v1/things", "garbage"))).status, 403);
  // Expired signed token no longer traps the browser in a write-block.
  const expired = await signImpersonationToken(
    payload({ iat: 1_000_000, exp: 1_000_000 + 600 }),
    SECRET,
  );
  assert.notEqual((await middleware(req("POST", "/api/v1/things", expired))).status, 403);
});

test("middleware: gate is dark when PLATFORM_IMPERSONATION_ENABLED is off", async () => {
  const live = await signImpersonationToken(
    payload({ iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 1800 }),
    SECRET,
  );
  const prev = process.env.PLATFORM_IMPERSONATION_ENABLED;
  process.env.PLATFORM_IMPERSONATION_ENABLED = "0";
  try {
    assert.notEqual((await middleware(req("POST", "/api/v1/things", live))).status, 403);
  } finally {
    process.env.PLATFORM_IMPERSONATION_ENABLED = prev;
  }
});

// ---------------------------------------------------------------------------
// structural pins on the server wiring (these modules are `server-only`, so
// the unit runner can't import them — assert the guards are physically there)
// ---------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import path from "node:path";
const src = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

test("wiring: org swap + write guards are in the central helpers", () => {
  assert.match(src("src/features/auth/permissions.ts"), /overlayImpersonation\(base, active\)/);
  assert.match(src("src/features/auth/permissions.ts"), /assertWritableContext\(ctx\)/);
  assert.match(src("src/features/auth/current-user.ts"), /impersonating\?\.organizationId/);
  const sa = src("src/features/auth/require-super-admin.ts");
  assert.match(sa, /assertWritableContext\(ctx\)/);
  // requireSuperAdmin (admin-only) must NOT use the support-aware tier check.
  const body = sa.slice(sa.indexOf("export async function requireSuperAdmin"), sa.indexOf("export async function requirePlatformViewer"));
  assert.match(body, /isPlatformAdminEmail\(ctx\.appUser\.email\)/);
  assert.doesNotMatch(body, /getPlatformTier/);
});

test("wiring: every platform mutation module gates on requireSuperAdmin (admin tier)", () => {
  for (const f of [
    "src/lib/subscription-os/actions.ts",
    "src/lib/subscription-os/plan-actions.ts",
    "src/lib/subscription-os/org-provisioning-actions.ts",
    "src/lib/platform-flags/actions.ts",
    "src/lib/platform-users/actions.ts",
    "src/lib/agents/actions.ts",
    "src/lib/development/server/organizations/organization-actions.ts",
    "src/app/(platform-app)/platform/support/actions.ts",
  ]) {
    assert.match(src(f), /requireSuperAdmin/, f);
    if (!f.endsWith("subscription-os/actions.ts")) {
      assert.doesNotMatch(src(f), /requirePlatformViewer/, `${f} must not use the viewer gate for mutations`);
    }
  }
  // Only the impersonation start action accepts the support tier.
  assert.match(src("src/lib/subscription-os/actions.ts"), /requirePlatformViewer/);
});

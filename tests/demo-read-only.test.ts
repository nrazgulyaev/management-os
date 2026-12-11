import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign as nodeSign } from "node:crypto";
import {
  allowedProductsFromMetadata,
  extractAccessToken,
  isDemoReadOnlyClaims,
  isSafeMethod,
  isWriteAllowedPath,
} from "../src/features/auth/demo-read-only-pure";
import { verifySupabaseJwt } from "../src/features/auth/jwt-verify";
import { DEMO_LOGINS } from "../scripts/lib/demo-logins";
import { ASSIGNABLE_INTERNAL_ROLES } from "../src/features/team/internal-roles";
import { VALID_CABINET_ROLES } from "../src/features/team/role-keys";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const b64u = (s: string | Buffer) => Buffer.from(s).toString("base64url");

test("safe methods and sign-in/out paths stay open", () => {
  assert.equal(isSafeMethod("GET"), true);
  assert.equal(isSafeMethod("post"), false);
  for (const p of ["/login", "/login/mfa", "/auth/sign-out", "/auth/confirm", "/reset-password", "/no-product-access"]) {
    assert.equal(isWriteAllowedPath(p), true, p);
  }
  for (const p of ["/dashboard/villas", "/development-os/handovers", "/api/team/invite", "/loginx", "/authx"]) {
    assert.equal(isWriteAllowedPath(p), false, p);
  }
});

test("access token is read from plain, base64 and chunked session cookies", () => {
  const session = JSON.stringify({ access_token: "a.b.c", refresh_token: "r" });
  assert.equal(extractAccessToken([{ name: "sb-ref-auth-token", value: session }]), "a.b.c");
  const enc = `base64-${b64u(session)}`;
  assert.equal(extractAccessToken([{ name: "sb-ref-auth-token", value: enc }]), "a.b.c");
  assert.equal(
    extractAccessToken([
      { name: "sb-ref-auth-token.1", value: enc.slice(10) },
      { name: "sb-ref-auth-token.0", value: enc.slice(0, 10) },
    ]),
    "a.b.c",
  );
  assert.equal(extractAccessToken([{ name: "sb-ref-auth-token", value: '["x.y.z","r"]' }]), "x.y.z");
  assert.equal(extractAccessToken([{ name: "other", value: session }]), null);
  assert.equal(extractAccessToken([{ name: "sb-ref-auth-token", value: "garbage" }]), null);
});

test("claims helpers", () => {
  assert.equal(isDemoReadOnlyClaims({ app_metadata: { demo_read_only: true } }), true);
  assert.equal(isDemoReadOnlyClaims({ user_metadata: { demo_read_only: true } }), false);
  assert.deepEqual(allowedProductsFromMetadata({ allowed_products: ["mgmt"] }), ["mgmt"]);
  assert.equal(allowedProductsFromMetadata({}), null);
});

test("ES256 verification: genuine passes, tampered / foreign / HS256 fail", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "ES256", use: "sig" };
  const { privateKey: otherKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ keys: [jwk] }))) as typeof fetch;
  try {
    const mk = (claims: object, key = privateKey, header: object = { alg: "ES256", kid: "k1" }) => {
      const h = b64u(JSON.stringify(header));
      const c = b64u(JSON.stringify(claims));
      const sig = nodeSign("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" });
      return `${h}.${c}.${b64u(sig)}`;
    };
    const good = mk({ sub: "u", app_metadata: { demo_read_only: true } });
    const r = await verifySupabaseJwt(good);
    assert.equal(r.status, "valid");
    assert.equal(r.status === "valid" && isDemoReadOnlyClaims(r.claims), true);
    const parts = good.split(".");
    parts[1] = b64u(JSON.stringify({ sub: "u", app_metadata: {} }));
    assert.equal((await verifySupabaseJwt(parts.join("."))).status, "invalid");
    assert.equal((await verifySupabaseJwt(mk({ sub: "u" }, otherKey))).status, "invalid");
    assert.equal((await verifySupabaseJwt(mk({ sub: "u" }, privateKey, { alg: "HS256", kid: "k1" }))).status, "invalid");
    assert.equal((await verifySupabaseJwt("nope")).status, "invalid");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("middleware runs the demo gate on every non-GET and only fails open on JWKS outage", () => {
  const src = read("src/middleware.ts");
  assert.match(src, /async function demoReadOnlyGate/);
  assert.match(src, /if \(result\.status === "unavailable"\) return null;/);
  assert.match(src, /if \(result\.status === "valid" && !isDemoReadOnlyClaims\(result\.claims\)\) return null;/);
  assert.match(src, /status: 403/);
});

test("sign-out works without a server action; product limit enforced server-side", () => {
  assert.match(read("src/components/auth/sign-out-button.tsx"), /action="\/auth\/sign-out"/);
  assert.match(read("src/app/(auth)/auth/sign-out/route.ts"), /export async function POST/);
  assert.match(read("src/features/auth/products-access.ts"), /allowedProductsFromMetadata\(/);
});

test("demo logins: one product each, real role keys, flagged read-only", () => {
  const internal = new Set<string>(ASSIGNABLE_INTERNAL_ROLES);
  const cabinet = new Set<string>(VALID_CABINET_ROLES as readonly string[]);
  assert.ok(DEMO_LOGINS.some((d) => d.product === "mgmt"));
  assert.ok(DEMO_LOGINS.some((d) => d.product === "dev"));
  for (const d of DEMO_LOGINS) {
    assert.ok(d.email.endsWith("@demo.arconique.com"));
    if (d.internalRole) assert.ok(internal.has(d.internalRole), d.internalRole);
    if (d.cabinetRole) assert.ok(cabinet.has(d.cabinetRole), d.cabinetRole);
    assert.notEqual(d.internalRole, "super_admin");
    assert.notEqual(d.cabinetRole, "admin");
  }
  const script = read("scripts/provision-demo-logins.ts");
  assert.match(script, /demo_read_only: true, allowed_products: \[d\.product\]/);
  assert.doesNotMatch(script, /console\.log\([^)]*password\b(?!:)/);
});

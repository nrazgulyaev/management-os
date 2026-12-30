// A tiny stand-in for Supabase Auth (GoTrue) + Storage on localhost, enough for
// @supabase/ssr getUser(), the middleware's JWKS check and the admin/storage
// calls pages make. It trusts whatever `sub` the token names: TEST USE ONLY.
import { createServer } from "node:http";
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { AUTH_PORT, OUT, localDatabaseUrl } from "./env.mjs";

// one key per output folder, so a script can mint cookies for a server another
// process started
const KEY_FILE = path.join(OUT, "fake-auth-key.pem");
if (!existsSync(KEY_FILE)) {
  writeFileSync(KEY_FILE, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "pem", type: "pkcs8" }));
}
const privateKey = createPrivateKey(readFileSync(KEY_FILE));
const publicKey = createPublicKey(privateKey);
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "page-walk", alg: "ES256", use: "sig" };
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const EXP = () => Math.floor(Date.now() / 1000) + 86400;

const userOf = (sub, email) => ({
  id: sub, email, aud: "authenticated", role: "authenticated",
  app_metadata: { provider: "email" }, user_metadata: {}, identities: [], factors: [],
  created_at: "2026-01-01T00:00:00Z",
});

function mint(sub, email) {
  const head = b64({ alg: "ES256", kid: "page-walk", typ: "JWT" });
  const body = b64({ sub, email, aud: "authenticated", role: "authenticated", exp: EXP(), app_metadata: {} });
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${head}.${body}.${sig}`;
}

/** The auth cookie @supabase/ssr expects for NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:* */
export function sessionCookie(sub, email) {
  const session = {
    access_token: mint(sub, email), refresh_token: "page-walk-refresh", token_type: "bearer",
    expires_in: 86400, expires_at: EXP(), user: userOf(sub, email),
  };
  return { name: "sb-127-auth-token", value: `base64-${b64(session)}` };
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export function startFakeSupabase() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*" });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return send(204);
    req.resume();
    const p = url.pathname;
    if (p === "/auth/v1/.well-known/jwks.json") return send(200, { keys: [jwk] });
    if (p === "/auth/v1/user") {
      const token = (req.headers.authorization ?? "").replace(/^Bearer /i, "");
      try {
        const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
        if (!claims.sub) throw new Error("no sub");
        return send(200, userOf(claims.sub, claims.email));
      } catch {
        return send(401, { message: "invalid token" });
      }
    }
    if (p === "/auth/v1/logout") return send(204);
    if (p === "/auth/v1/admin/users" && req.method === "POST") {
      // a new login also needs its auth.users row for the app's foreign keys
      const sub = randomUUID();
      const sql = postgres(localDatabaseUrl(), { max: 1, onnotice: () => {} });
      return void sql`insert into auth.users (id) values (${sub})`
        .then(() => send(200, userOf(sub, `${sub}@page-walk.example.test`)), (e) => send(500, { message: e.message }))
        .finally(() => sql.end());
    }
    if (p === "/auth/v1/admin/users") return send(200, { users: [], aud: "authenticated" });
    const admin = p.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);
    if (admin) return send(200, userOf(admin[1], "user@page-walk.example.test"));
    if (p.startsWith("/storage/v1/object/sign/")) {
      return send(200, { signedURL: `/object/public/fake${p.slice("/storage/v1/object/sign".length)}?token=t`, signedUrls: [] });
    }
    if (p.startsWith("/storage/v1/object/") && req.method !== "GET") return send(200, { Id: randomUUID(), Key: p.slice("/storage/v1/object/".length) });
    if (p.startsWith("/storage/v1/object/")) {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(PNG);
    }
    if (p.startsWith("/storage/v1/bucket")) return send(200, []);
    return send(404, { message: "not implemented by page-walk fake" });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(AUTH_PORT, "127.0.0.1", () => resolve(server));
  });
}

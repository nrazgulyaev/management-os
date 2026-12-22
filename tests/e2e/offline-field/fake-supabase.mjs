// Local stand-in for the Supabase auth + storage HTTP APIs, for this suite only.
// Any password is accepted for an email that exists in the LOCAL test DB.
import { createServer } from "node:http";
import { generateKeyPairSync, sign, randomUUID, createHash } from "node:crypto";
import postgres from "postgres";

const PORT = Number(process.env.FAKE_SUPABASE_PORT ?? 4122);
const DB = process.env.DATABASE_URL ?? "";
if (!/@localhost[:/]/.test(DB)) throw new Error("refusing: DATABASE_URL must be a localhost test DB");
const sql = postgres(DB, { max: 2, onnotice: () => {} });

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "e2e", alg: "ES256", use: "sig" };
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");

const sessions = new Map(); // session id -> user
const refresh = new Map(); // refresh token -> session id
const uploads = new Map(); // "bucket/path" -> { size, sha256 }

function mint(user) {
  const sid = randomUUID();
  sessions.set(sid, user);
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const head = b64({ alg: "ES256", typ: "JWT", kid: "e2e" });
  const body = b64({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", session_id: sid, exp, app_metadata: {} });
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  const rt = randomUUID();
  refresh.set(rt, sid);
  return { access_token: `${head}.${body}.${sig}`, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: rt, user };
}

const userOf = (id, email) => ({ id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });

function sessionFrom(req) {
  const t = (req.headers.authorization ?? "").replace(/^Bearer /, "").split(".")[1];
  if (!t) return null;
  try {
    const c = JSON.parse(Buffer.from(t, "base64url").toString());
    return sessions.has(c.session_id) ? { sid: c.session_id, user: sessions.get(c.session_id) } : null;
  } catch {
    return null;
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const cors = {
    "access-control-allow-origin": req.headers.origin ?? "*",
    "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "*",
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
  };
  const send = (status, body) => {
    res.writeHead(status, { "content-type": "application/json", ...cors });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  if (req.method === "OPTIONS") return send(204);
  const p = url.pathname;
  const json = () => {
    try { return JSON.parse(raw.toString() || "{}"); } catch { return {}; }
  };

  // ---- test controls
  if (p === "/__ctl/ping") return send(200, { ok: true });
  if (p === "/__ctl/expire") {
    const email = json().email;
    for (const [sid, u] of sessions) if (!email || u.email === email) sessions.delete(sid);
    return send(200, { ok: true });
  }
  if (p === "/__ctl/uploads") return send(200, Object.fromEntries(uploads));

  // ---- auth
  if (p === "/auth/v1/.well-known/jwks.json") return send(200, { keys: [jwk] });
  if (p === "/auth/v1/token") {
    const grant = url.searchParams.get("grant_type");
    if (grant === "password") {
      const [u] = await sql`select auth_user_id, email from app_users where email = ${String(json().email)} limit 1`;
      if (!u) return send(400, { error: "invalid_grant", error_description: "Invalid login credentials" });
      return send(200, mint(userOf(u.auth_user_id, u.email)));
    }
    const sid = refresh.get(json().refresh_token);
    if (!sid || !sessions.has(sid)) return send(400, { error: "invalid_grant", code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
    return send(200, mint(sessions.get(sid)));
  }
  if (p === "/auth/v1/user") {
    const s = sessionFrom(req);
    return s ? send(200, s.user) : send(403, { code: "session_not_found", msg: "Session not found" });
  }
  if (p === "/auth/v1/logout") {
    const s = sessionFrom(req);
    if (s) sessions.delete(s.sid);
    return send(204);
  }

  // ---- storage (signed upload + signed download URL)
  if (p.startsWith("/storage/v1/object/upload/sign/")) {
    const key = decodeURIComponent(p.slice("/storage/v1/object/upload/sign/".length));
    if (req.method === "POST") return send(200, { url: `/object/upload/sign/${key}?token=t` });
    if (req.method === "PUT") {
      uploads.set(key, { size: raw.length, sha256: createHash("sha256").update(raw).digest("hex") });
      return send(200, { Key: key });
    }
  }
  if (p.startsWith("/storage/v1/object/list/")) {
    const bucket = p.slice("/storage/v1/object/list/".length);
    const { prefix = "", search = "" } = json();
    const dir = `${bucket}/${prefix}/`;
    return send(200, [...uploads.keys()].filter((k) => k.startsWith(dir) && k.slice(dir.length).includes(search)).map((k) => ({ name: k.slice(dir.length) })));
  }
  if (p.startsWith("/storage/v1/object/sign/")) return send(200, { signedURL: "/object/none?token=t", signedUrl: "/object/none" });
  return send(404, { error: "not implemented" });
}).listen(PORT, () => console.log(`fake supabase on ${PORT}`));

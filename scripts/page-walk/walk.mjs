// Requests every page.tsx route over HTTP as each persona and records status,
// time, server-component errors, server-log errors and cross-tenant text.
//   DATABASE_URL=... node scripts/page-walk/walk.mjs [--only=<regex of route patterns>]
// Needs `seed.mts` (fixtures.json) and a build made by `build.mjs`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { APP, OUT, localDatabaseUrl } from "./env.mjs";
import { sessionCookie } from "./fake-supabase.mjs";
import { startServers } from "./servers.mjs";
import { listRoutes, patternRegex } from "./routes.mjs";
import { fallbackIds } from "./fallback-ids.mjs";

const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const fx = JSON.parse(readFileSync(path.join(OUT, "fixtures.json"), "utf8"));
const all = listRoutes();
const routes = only ? all.filter((r) => new RegExp(only).test(r.pattern)) : all;
const statics = routes.filter((r) => !r.params.length);
const dynamics = routes.filter((r) => r.params.length);
const staticSet = new Set(all.filter((r) => !r.params.length).map((r) => r.pattern));

const ORG_OF = { admin: "rich", empty: "empty", other: "other", investor: "rich", owner: "rich", buyer: "rich" };
const STAFF = /^\/(dashboard|development-os|field)(\/|$)/;
/** Who walks a static page. The first one is the page's primary persona. */
function personasFor(pattern) {
  if (STAFF.test(pattern)) return ["admin", "empty", "other"];
  if (pattern.startsWith("/platform")) return ["platform"];
  if (pattern.startsWith("/investor-portal")) return ["investor"];
  if (pattern.startsWith("/owner/") || pattern === "/owner") return ["owner"];
  if (pattern.startsWith("/buyer-portal")) return fx.personas.buyer ? ["buyer"] : ["anon"];
  return ["anon"];
}
const cookieOf = (p) => {
  if (p === "anon") return "";
  const c = sessionCookie(fx.personas[p].sub, fx.personas[p].email);
  return `${c.name}=${c.value}`;
};
/** Text owned by tenants other than the persona's own (the platform console sees everyone). */
const foreignFor = (persona) => {
  if (persona === "platform") return [];
  const own = ORG_OF[persona] ?? "rich";
  return Object.entries(fx.canaries).filter(([k]) => k !== own).flatMap(([, v]) => v);
};

/** Whole-token match: "b@x.test" must not be found inside "db@x.test". */
function mentions(body, v) {
  for (let i = body.indexOf(v); i >= 0; i = body.indexOf(v, i + 1)) {
    if (!/[A-Za-z0-9._-]/.test(body[i - 1] ?? "") && !/[A-Za-z0-9_-]/.test(body[i + v.length] ?? "")) return true;
  }
  return false;
}

const sql = postgres(localDatabaseUrl(), { max: 1, onnotice: () => {} });
const server = await startServers("server.log");
const results = [];
const links = {}; // org -> pattern -> Set(values[])
// most specific first: "/x/[slug]/new" must win over "/x/[slug]/[code]"
const matchers = [...dynamics]
  .sort((a, b) => a.params.length - b.params.length || b.pattern.length - a.pattern.length)
  .map((r) => ({ r, re: patternRegex(r.pattern) }));
function harvest(html, org) {
  if (!org) return;
  for (const m of html.matchAll(/href="(\/[^"#?]*)/g)) {
    const href = m[1].replace(/\/$/, "");
    if (staticSet.has(href)) continue;
    for (const { r, re } of matchers) {
      const hit = href.match(re);
      if (!hit) continue;
      const set = (((links[org] ??= {})[r.pattern]) ??= new Map());
      if (set.size < 2) set.set(href, hit.slice(1));
      break;
    }
  }
}

const OK_DIGEST = /^(NEXT_NOT_FOUND|NEXT_REDIRECT|NEXT_HTTP_ERROR_FALLBACK|BAILOUT_TO_CLIENT_SIDE_RENDERING|DYNAMIC_SERVER_USAGE)/;
const NOISE = /ExperimentalWarning|punycode|^\s*$/;

async function visit(route, url, persona, kind) {
  // one walker, many stay pages: don't trip the guest rate limit
  if (url.startsWith("/stay/")) await sql`delete from guest_stay_rate_limits`;
  const from = server.log.text.length;
  const started = Date.now();
  const chain = [];
  let status = 0, body = "", target = url, failure = null;
  try {
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(APP + target, { headers: { cookie: cookieOf(persona) }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      status = res.status;
      body = await res.text();
      const loc = res.headers.get("location");
      if (status >= 300 && status < 400 && loc) {
        chain.push(`${status} ${loc}`);
        target = loc.startsWith("http") ? new URL(loc).pathname + new URL(loc).search : loc;
        continue;
      }
      break;
    }
  } catch (e) {
    failure = e.name === "TimeoutError" ? "timeout" : String(e.cause?.message ?? e.message);
  }
  const ms = Date.now() - started;
  await new Promise((r) => setTimeout(r, 15));
  const log = server.log.text.slice(from).split("\n").filter((l) => !NOISE.test(l)).join("\n");
  const digests = new Set();
  for (const m of body.matchAll(/data-dgst="([^"]+)"/g)) digests.add(m[1]);
  for (const m of body.matchAll(/:E\{\\?"digest\\?":\\?"([^"\\]+)/g)) digests.add(m[1]);
  const notFound = status === 404 || [...digests].some((d) => d.includes("404") || d === "NEXT_NOT_FOUND") || body.includes("NEXT_HTTP_ERROR_FALLBACK;404");
  // a redirect thrown after streaming began is delivered inside the 200 response
  const streamed = [...digests].find((d) => d.startsWith("NEXT_REDIRECT"));
  if (streamed) chain.push(`streamed ${streamed.split(";")[2]}`);
  const real = [...digests].filter((d) => !OK_DIGEST.test(d));
  // text echoed from the URL itself proves nothing
  const leaks = foreignFor(persona).filter((v) => !decodeURIComponent(url).includes(v) && mentions(body, v)).slice(0, 8);
  const logError = /\[pg-error\]|⨯|\berror\b|Error:|Failed query|PostgresError|"level":"(error|warn)"/i.test(log);
  const verdict = failure || status >= 500 || real.length ? "broken"
    : leaks.length ? "leak"
    : logError ? "logged-error"
    : notFound ? "not-found"
    : chain.length ? "redirect"
    : status >= 400 ? "http-" + status
    : "ok";
  results.push({ pattern: route.pattern, url, persona, kind, status, ms, verdict, chain, digests: real, leaks, failure, log: verdict === "broken" || logError ? log.slice(0, 4000) : undefined });
  harvest(body, ORG_OF[persona]);
}

for (const r of statics) for (const p of personasFor(r.pattern)) await visit(r, r.pattern, p, "static");
console.log("static pages done:", results.length);

// ---- dynamic pages ----
const TOKEN_FOR = [["/stay/", "stay"], ["/offer/", "offer"], ["/esign/", "esign"], ["/data-room/", "dataroom"], ["/unsubscribe/", "unsubscribe"], ["/book/hold/", "hold"], ["/vendor/service/", "vendor"], ["/accept-invitation/", "invite"]];
const fill = (pattern, values) => { let i = 0; return pattern.replace(/\[[^\]]+\]/g, () => encodeURIComponent(values[i++])); };
const primary = (r) => personasFor(r.pattern)[0];
const noRealId = [];
const done = new Set();
async function realUrls(r, org) {
  const out = new Set();
  const token = TOKEN_FOR.find(([p]) => r.pattern.startsWith(p));
  if (token && org === "rich" && fx.tokens[token[1]] && r.params.length === 1) out.add(fill(r.pattern, [fx.tokens[token[1]]]));
  for (const href of links[org]?.[r.pattern]?.keys() ?? []) out.add(href);
  if (!out.size) {
    const values = await fallbackIds(sql, r.pattern, fx.orgs[org], fx, links[org]);
    if (values) out.add(fill(r.pattern, values));
  }
  return [...out].slice(0, 2);
}
for (let round = 0; round < 3; round++) {
  for (const r of dynamics) {
    const p = primary(r);
    const org = ORG_OF[p] ?? "rich";
    for (const url of await realUrls(r, org)) {
      if (done.has(p + url)) continue;
      done.add(p + url);
      await visit(r, url, p, "real-id");
    }
    if (STAFF.test(r.pattern)) {
      for (const url of await realUrls(r, "other")) {
        if (done.has("other" + url)) continue;
        done.add("other" + url);
        await visit(r, url, "other", "real-id");
      }
    }
  }
}
for (const r of dynamics) {
  const p = primary(r);
  if (!results.some((x) => x.pattern === r.pattern && x.kind === "real-id")) noRealId.push(r.pattern);
  // missing record: a well-formed id and a malformed one must both be a clean 404
  for (const bogus of ["00000000-0000-4000-8000-000000000000", "page-walk-missing"]) {
    await visit(r, fill(r.pattern, r.params.map(() => bogus)), p, "bogus");
  }
  // somebody else's ids
  if (STAFF.test(r.pattern)) {
    for (const url of await realUrls(r, "rich")) for (const who of ["other", "empty"]) await visit(r, url, who, "cross-tenant");
    for (const url of await realUrls(r, "other")) await visit(r, url, "admin", "cross-tenant");
  }
}
await sql.end();
server.stop();

writeFileSync(path.join(OUT, only ? "results.only.json" : "results.json"), JSON.stringify({ results, noRealId, routes: routes.length }, null, 1));
const tally = (key) => results.reduce((a, r) => ((a[r[key]] = (a[r[key]] ?? 0) + 1), a), {});
console.log("routes:", routes.length, "requests:", results.length);
console.log("verdicts:", tally("verdict"));
console.log("dynamic routes without a real id:", noRealId.length);
for (const r of results.filter((r) => r.verdict === "broken" || r.verdict === "leak")) {
  console.log(r.verdict.toUpperCase(), r.persona, r.kind, r.status, r.url, r.failure ?? "", r.digests.join(","), r.leaks.slice(0, 3).join(" | "));
}
process.exit(0);

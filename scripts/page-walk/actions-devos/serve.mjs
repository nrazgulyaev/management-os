// Keeps the walk's app + fake auth running and writes one session cookie per
// persona to <OUT>/cookies.json, so action flows can be re-run without restarts.
//   DATABASE_URL=... node scripts/page-walk/actions-devos/serve.mjs
import { writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { OUT } from "../env.mjs";
import { sessionCookie } from "../fake-supabase.mjs";
import { startServers } from "../servers.mjs";

await startServers("server-actions-devos.log");
const fx = JSON.parse(readFileSync(path.join(OUT, "fixtures.json"), "utf8"));
const write = () => {
  const cur = JSON.parse(readFileSync(path.join(OUT, "fixtures.json"), "utf8"));
  writeFileSync(path.join(OUT, "cookies.json"), JSON.stringify(Object.fromEntries(Object.entries(cur.personas).map(([k, p]) => [k, sessionCookie(p.sub, p.email)]))));
};
write();
// personas added by the flows (restricted roles) get a cookie within a second
setInterval(write, 1000);
console.log("serving");

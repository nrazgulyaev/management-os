// Starts the fake Supabase and `next start`, capturing the server log.
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { APP, APP_PORT, OUT, PG_TAP_PORT, ROOT, appEnv, localDatabaseUrl, refuseEnvFiles } from "./env.mjs";
import { startPgTap } from "./pg-tap.mjs";
import { startFakeSupabase } from "./fake-supabase.mjs";

export async function startServers(logName) {
  refuseEnvFiles();
  const fake = await startFakeSupabase();
  const busy = await fetch(APP).then(() => true, () => false);
  if (busy) throw new Error(`page-walk: port ${APP_PORT} is already in use (set PAGE_WALK_APP_PORT)`);
  const log = { text: "" };
  const file = createWriteStream(path.join(OUT, logName));
  const append = (d) => { log.text += d; file.write(d); };
  const tap = await startPgTap(PG_TAP_PORT, (line) => append(line + "\n"));
  // the app talks to the database through the tap
  const dbUrl = new URL(localDatabaseUrl());
  dbUrl.port = String(PG_TAP_PORT);
  const next = spawn(process.execPath, [path.join(ROOT, "node_modules/next/dist/bin/next"), process.env.PAGE_WALK_DEV ? "dev" : "start", "-p", String(APP_PORT)], {
    cwd: ROOT, env: { ...appEnv(), DATABASE_URL: dbUrl.href, ...(process.env.PAGE_WALK_DEV ? { NODE_ENV: "development" } : {}) }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const s of [next.stdout, next.stderr]) s.on("data", append);
  const stop = () => { next.kill("SIGTERM"); fake.close(); fake.closeAllConnections(); tap.close(); file.end(); };
  process.on("exit", () => next.kill("SIGTERM"));
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${APP}/manifest.json`).then((r) => r.ok, () => false)) return { log, stop };
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error(`page-walk: next start did not come up:\n${log.text.slice(-2000)}`);
}

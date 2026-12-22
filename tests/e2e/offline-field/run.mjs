// Build the app against the fake Supabase, then run the suite.
//   node tests/e2e/offline-field/run.mjs [--no-build] [playwright args...]
import { spawnSync } from "node:child_process";
import { appEnv } from "./env.mjs";

const args = process.argv.slice(2);
const run = (cmd, a, env) => {
  const r = spawnSync(cmd, a, { stdio: "inherit", env });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
if (args[0] === "--no-build") args.shift();
else run("npm", ["run", "build"], appEnv);
run("npx", ["playwright", "test", "-c", "tests/e2e/offline-field/playwright.config.ts", ...args], process.env);

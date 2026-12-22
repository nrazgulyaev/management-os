// `next build` with the walk's env (NEXT_PUBLIC_* values are inlined at build time).
//   DATABASE_URL=postgres://postgres@localhost:54329/<db> node scripts/page-walk/build.mjs
import { spawnSync } from "node:child_process";
import { ROOT, appEnv, refuseEnvFiles } from "./env.mjs";

refuseEnvFiles();
const r = spawnSync("npm", ["run", "build"], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...appEnv(), NODE_OPTIONS: "--max-old-space-size=8192" },
});
process.exit(r.status ?? 1);

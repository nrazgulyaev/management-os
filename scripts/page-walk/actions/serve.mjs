// Keeps the built app (+ fake auth) running so action scripts can be run repeatedly.
//   DATABASE_URL=... node scripts/page-walk/actions/serve.mjs
import { startServers } from "../servers.mjs";

const server = await startServers("server-actions.log");
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { server.stop(); process.exit(0); });
console.log("ready");
setInterval(() => {}, 1 << 30);

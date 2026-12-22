// Keeps the built app (+ fake auth) running so action scripts can be run repeatedly.
//   DATABASE_URL=... node scripts/page-walk/actions/serve.mjs
import { startServers } from "../servers.mjs";

await startServers("server-actions.log");
console.log("ready");
setInterval(() => {}, 1 << 30);

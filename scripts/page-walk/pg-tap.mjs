// Pass-through proxy in front of the local Postgres that reports every error the
// database returns. Pages wrap queries in safeQuery(), which is silent in a
// production build — without this, a broken query just renders as "no data".
import net from "node:net";
import { localDatabaseUrl } from "./env.mjs";

export function startPgTap(port, onError) {
  const target = new URL(localDatabaseUrl());
  const server = net.createServer((client) => {
    const db = net.connect(Number(target.port), target.hostname);
    let buf = Buffer.alloc(0);
    db.on("data", (chunk) => {
      client.write(chunk);
      buf = Buffer.concat([buf, chunk]);
      // backend messages: 1 byte type, int32 length (includes itself), body
      while (buf.length >= 5 && buf.length >= 1 + buf.readInt32BE(1)) {
        const end = 1 + buf.readInt32BE(1);
        if (buf[0] === 0x45 /* ErrorResponse */) {
          const fields = Object.fromEntries(buf.subarray(5, end).toString().split("\0").filter(Boolean).map((f) => [f[0], f.slice(1)]));
          onError(`[pg-error] ${fields.C} ${fields.M}`);
        }
        buf = buf.subarray(end);
      }
    });
    client.pipe(db);
    const close = () => { client.destroy(); db.destroy(); };
    for (const s of [client, db]) { s.on("error", close); s.on("close", close); }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

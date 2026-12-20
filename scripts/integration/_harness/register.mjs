// Test harness: lets integration scripts call REAL server actions on a local
// DB without Supabase. Swaps the Supabase session helper for a stub driven by
// globalThis.__TEST_AUTH_USER, and stubs next/cache (revalidatePath & co. are
// no-ops outside a request). tsx loads app .ts files as CJS, so patch both the
// CJS loader (Module._load) and register an ESM resolve hook.
//   npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs <script>
import Module, { register } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const SUPA = path.join(here, "stub-supabase-server.cjs");
const CACHE = path.join(here, "stub-next-cache.cjs");
const HDR = path.join(here, "stub-next-headers.cjs");
const NAV = path.join(here, "stub-next-navigation.cjs");

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "next/headers") return origLoad.call(this, HDR, parent, isMain);
  if (request === "next/navigation") return origLoad.call(this, NAV, parent, isMain);
  if (request === "next/cache") return origLoad.call(this, CACHE, parent, isMain);
  if (/supabase\/server$/.test(request) || /supabase\/server\.[tj]s$/.test(request)) {
    let resolved = "";
    try { resolved = Module._resolveFilename(request, parent, isMain); } catch { /* fallthrough */ }
    if (/[\\/]src[\\/]lib[\\/]supabase[\\/]server\.[tj]sx?$/.test(resolved)) {
      return origLoad.call(this, SUPA, parent, isMain);
    }
  }
  return origLoad.call(this, request, parent, isMain);
};
register("./hooks.mjs", import.meta.url);

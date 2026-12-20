import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const SUPA = pathToFileURL(path.join(here, "stub-supabase-server.cjs")).href;
const CACHE = pathToFileURL(path.join(here, "stub-next-cache.cjs")).href;
const HDR = pathToFileURL(path.join(here, "stub-next-headers.cjs")).href;
const NAV = pathToFileURL(path.join(here, "stub-next-navigation.cjs")).href;
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/headers") return { url: HDR, shortCircuit: true };
  if (specifier === "next/navigation") return { url: NAV, shortCircuit: true };
  if (specifier === "next/cache") return { url: CACHE, shortCircuit: true };
  const r = await nextResolve(specifier, context);
  if (/\/src\/lib\/supabase\/server(\.[tj]sx?)?(\?.*)?$/.test(r.url)) return { ...r, url: SUPA, shortCircuit: true };
  return r;
}

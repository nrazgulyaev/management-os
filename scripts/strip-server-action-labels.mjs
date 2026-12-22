/**
 * Post-build step (runs right after `next build`).
 *
 * Vercel's Next.js builder emits ONE extra route per server action, whose only
 * job is to label requests with `x-server-action-name` for Vercel
 * observability. With ~1,270 actions those labels pushed the deployment over
 * Vercel's hard limit of 2,048 routes (`too_many_routes`), and every production
 * deploy from wave 6 (2026-12-20) on failed after a green build.
 *
 * The builder skips an action whose manifest entry has no `exportedName`.
 * Next.js never reads that field at runtime (it resolves actions through
 * `workers` / `layer`), so removing it changes nothing for users.
 *
 * The script also estimates the remaining route count and fails the build
 * (locally and in CI) before it reaches the limit again.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const VERCEL_ROUTE_LIMIT = 2048;
/** Fail here, not at the limit: the estimate ignores a few builder-internal routes. */
export const ROUTE_BUDGET = 1900;
/** Fixed routes the builder always adds (headers, RSC, middleware, errors). */
const FIXED_ROUTES = 60;

export function stripActionLabels(manifest) {
  let stripped = 0;
  for (const runtime of ["node", "edge"]) {
    for (const entry of Object.values(manifest[runtime] ?? {})) {
      if (entry && "exportedName" in entry) {
        delete entry.exportedName;
        stripped += 1;
      }
    }
  }
  return stripped;
}

const size = (v) =>
  Array.isArray(v) ? v.length : v && typeof v === "object" ? Object.values(v).reduce((n, x) => n + size(x), 0) : 0;

/** Each dynamic page costs three routes: data, RSC and HTML. */
export function estimateRoutes(routesManifest) {
  return (
    size(routesManifest.redirects) +
    size(routesManifest.headers) +
    size(routesManifest.rewrites) +
    size(routesManifest.dynamicRoutes) * 3 +
    FIXED_ROUTES
  );
}

function main() {
  const dist = resolve(process.cwd(), ".next");
  const actionsPath = join(dist, "server", "server-reference-manifest.json");
  const routesPath = join(dist, "routes-manifest.json");
  for (const p of [actionsPath, routesPath]) {
    if (!existsSync(p)) {
      console.error(`[routes] ${p} not found - did next build run?`);
      process.exit(1);
    }
  }
  const manifest = JSON.parse(readFileSync(actionsPath, "utf8"));
  const stripped = stripActionLabels(manifest);
  writeFileSync(actionsPath, JSON.stringify(manifest));

  const estimate = estimateRoutes(JSON.parse(readFileSync(routesPath, "utf8")));
  console.log(`[routes] removed ${stripped} server-action labels; ~${estimate} routes (Vercel limit ${VERCEL_ROUTE_LIMIT})`);
  if (estimate > ROUTE_BUDGET) {
    console.error(`[routes] over the ${ROUTE_BUDGET} budget: Vercel would soon reject the deploy (too_many_routes). Reduce dynamic pages or redirects.`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

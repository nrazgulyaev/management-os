/**
 * Keeps the pages people open every day loaded on the server.
 *
 * A page nobody opened for a while takes 1 to 3 seconds instead of 0.2: the
 * server first has to load its code. Until 2026-12-30 this sweep ran once a
 * day and without a session, so the auth wall in middleware answered every
 * request with a redirect and no page behind sign-in was ever warmed.
 *
 * Now it runs every 5 minutes and passes the wall with the cron secret (see
 * `isWarmUpRequest`). There is still no signed-in user, so the layout sends
 * the request to /login; by then the page's code is loaded, which is the point.
 * HEAD means no page body leaves the server.
 */

import "server-only";

import type { JobOutcome, JobRunHandle } from "./runner";
import { env } from "@/lib/env";
import { mapPool } from "@/lib/db/map-pool";
import { MGMT_DASHBOARD_NAV } from "@/config/navigation/management";
import { DEV_DASHBOARD_NAV } from "@/config/navigation/development";

/** Pages in no menu, or opened from outside. */
export const WARM_ROUTES = [
  "/",
  "/pricing",
  "/signup",
  "/login",
  "/dashboard",
  "/development-os",
  "/dashboard/front-office/arrivals",
  "/dashboard/front-office/departures",
  "/dashboard/front-office/in-house",
  "/dashboard/operations/maintenance",
  "/dashboard/system/health",
  "/owner",
  "/investor-portal/dashboard",
  "/buyer-portal/dashboard",
  "/field",
] as const;

/** The fixed list plus every daily page of both menus ("More" is left out). */
export function warmRoutes(): string[] {
  const daily = [...MGMT_DASHBOARD_NAV, ...DEV_DASHBOARD_NAV].flatMap((g) =>
    g.items.filter((i) => !i.more).map((i) => i.href.split("#")[0]),
  );
  return [...new Set<string>([...WARM_ROUTES, ...daily])];
}

/** Few at a time: a burst would start new cold servers instead of warming one. */
const AT_ONCE = 4;

async function ping(url: string): Promise<Response> {
  return fetch(url, {
    method: "HEAD",
    headers: { "x-warm-up": "1", authorization: `Bearer ${env.server.CRON_SECRET ?? ""}` },
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
  });
}

/** Each product has its own address: follow the one hop to it, and no other. */
async function warm(base: string, route: string): Promise<number> {
  const url = new URL(route, base);
  const res = await ping(url.href);
  const to = res.headers.get("location");
  if (!to) return res.status;
  const next = new URL(to, url);
  const sameSite = next.protocol === "https:" && next.hostname.endsWith(".arconique.com");
  if (sameSite && next.host !== url.host && next.pathname === url.pathname) return (await ping(next.href)).status;
  return res.status;
}

export async function runWarmRoutesJob(
  handle: JobRunHandle,
): Promise<JobOutcome> {
  const base = env.server.APP_BASE_URL ?? null;
  if (!base) {
    await handle.event(
      "warning",
      "APP_BASE_URL not configured — skipping warm-up sweep.",
    );
    return {
      status: "success",
      summary: "Skipped — APP_BASE_URL unset.",
      metrics: { warmed: 0, failed: 0, total: 0 },
    };
  }

  const startedAt = Date.now();
  const results = await mapPool(warmRoutes(), AT_ONCE, async (route) => {
    const t0 = Date.now();
    const [r] = await Promise.allSettled([warm(base, route)]);
    return r.status === "fulfilled"
      ? { status: "fulfilled" as const, value: { route, status: r.value, durationMs: Date.now() - t0 } }
      : r;
  });

  const ok = results.filter(
    (r) => r.status === "fulfilled" && r.value.status < 500,
  ).length;
  const failed = results.length - ok;
  const fulfilled: Array<{ route: string; status: number; durationMs: number }> = [];
  for (const r of results) {
    if (r.status === "fulfilled") fulfilled.push(r.value);
  }
  const slowest = fulfilled
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 3)
    .map((r) => `${r.route}=${r.durationMs}ms`)
    .join(", ");

  if (failed > 0) {
    await handle.event(
      "warning",
      `${failed} of ${results.length} warm-up requests did not return 2xx/3xx/4xx (counted as warmed if status<500).`,
    );
  }
  await handle.event(
    "info",
    `Slowest 3: ${slowest || "—"}; total wall ${Date.now() - startedAt}ms.`,
  );

  return {
    status: failed === 0 ? "success" : "partial_success",
    summary: `Warmed ${ok}/${results.length} routes.`,
    metrics: {
      warmed: ok,
      failed,
      total: results.length,
      durationMs: Date.now() - startedAt,
    },
  };
}

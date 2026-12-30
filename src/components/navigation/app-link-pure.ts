/** Signed-in areas whose frame has `PageArrival`. Every page there is rendered per request, so the automatic
 *  prefetch of `next/link` brings back nothing the click could use. */
const SIGNED_IN = /^\/(dashboard|development-os|owner|investor-portal|buyer-portal|platform)(?=[/?#]|$)/;

export function isSignedInHref(href: unknown): boolean {
  const path = typeof href === "string" ? href : (href as { pathname?: string | null } | null)?.pathname;
  return typeof path === "string" && SIGNED_IN.test(path);
}

export function pathOf(href: unknown): string | null {
  const path = typeof href === "string" ? href : (href as { pathname?: string | null } | null)?.pathname;
  if (typeof path !== "string") return null;
  return path.split(/[?#]/, 1)[0] || null;
}

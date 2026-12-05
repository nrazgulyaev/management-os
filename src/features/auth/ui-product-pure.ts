/**
 * PROD-2 (Stage 10.7 audit) — on product subdomains the middleware stamps
 * `x-product` and the root layout renders `<html data-product="…">`. On
 * `app.arconique.com` (a reserved host) and tenant hosts nothing was
 * stamped, so `<html>` had no `data-product`. Each app shell sets it on its
 * own wrapper div, but Radix dialogs portal into `<body>`, outside that
 * div. `[data-product] .modal` never matched, so the dialog rendered as
 * `position: static` below the fold, under the fixed overlay: every
 * `ui/modal` dialog (BOQ import, change orders, …) was invisible.
 *
 * Derive the product from the path for the app surfaces whose shells
 * already declare it. Pure, so middleware + tests share it.
 */
export type UiProduct = "management" | "development";

const PREFIXES: ReadonlyArray<readonly [string, UiProduct]> = [
  ["/development-os", "development"],
  ["/investor-portal", "development"],
  ["/dashboard", "management"],
  ["/buyer-portal", "management"],
  ["/owner", "management"],
  ["/stay", "management"],
];

export function uiProductForPath(pathname: string): UiProduct | null {
  for (const [prefix, product] of PREFIXES) {
    if (pathname === prefix || pathname.startsWith(prefix + "/")) return product;
  }
  return null;
}

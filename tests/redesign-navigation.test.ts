import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { activeNavHref, navGroupTitle } from "../src/components/dashboard/sidebar-nav-math";
import { activePortalNav, type PortalSection } from "../src/components/layout/portal-frame-math";
import { pageBand } from "../src/components/layout/page-band";

test("only the most specific menu row is active", () => {
  const groups = [
    { items: [{ href: "/dashboard", label: "Overview" }] },
    { items: [{ href: "/dashboard/bookings", label: "Bookings" }, { href: "/dashboard/bookings/sync", label: "Sync" }] },
  ] as Parameters<typeof activeNavHref>[0];
  assert.equal(activeNavHref(groups, "/dashboard/bookings/sync", "/dashboard"), "/dashboard/bookings/sync");
  assert.equal(activeNavHref(groups, "/dashboard/bookings/123", "/dashboard"), "/dashboard/bookings");
  assert.equal(activeNavHref(groups, "/dashboard", "/dashboard"), "/dashboard");
});

test("menu group titles read as sentences", () => {
  assert.equal(navGroupTitle("FRONT OFFICE"), "Front office");
});

const SECTIONS: PortalSection[] = [
  { label: "Home", items: [{ href: "/owner", label: "Home", exact: true }] },
  { label: "Settings", items: [{ href: "/owner/preferences", label: "Preferences" }, { href: "/owner/preferences/payout", label: "Payout" }] },
];

test("portal menu: longest match wins, exact items do not swallow the pages below", () => {
  assert.equal(activePortalNav(SECTIONS, "/owner")?.item.label, "Home");
  assert.equal(activePortalNav(SECTIONS, "/owner/preferences/payout")?.item.label, "Payout");
  assert.equal(activePortalNav(SECTIONS, "/owner/unknown"), null);
});

test("photo band points at a file that exists", () => {
  const url = pageBand("/dashboard/bookings");
  assert.ok(url && existsSync(new URL(`../public${url}`, import.meta.url)));
  assert.equal(pageBand("/dashboard/bookings/sync"), null);
});

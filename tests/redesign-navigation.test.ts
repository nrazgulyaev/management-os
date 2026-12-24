import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { activeNavHref, splitRail } from "../src/components/dashboard/sidebar-nav-math";
import { activePortalNav, type PortalSection } from "../src/components/layout/portal-frame-math";
import { DEV_DASHBOARD_NAV } from "../src/config/navigation/development";
import { MGMT_DASHBOARD_NAV } from "../src/config/navigation/management";
import { devNavFor } from "../src/config/navigation/dev-role-nav";
import { roleHomeFor } from "../src/features/workspace/role-home";
import { focusSections, ROLE_SECTIONS } from "../src/config/navigation/role-sections";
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

test("the rail keeps to the sections of the role and always shows the open one", () => {
  const focus = focusSections(["concierge"]);
  assert.ok(focus);
  const { shown, rest } = splitRail(MGMT_DASHBOARD_NAV, [...focus], "Finance");
  assert.deepEqual(shown.map((g) => g.title), ["Home", "Bookings", "Front desk", "Operations", "Finance"]);
  assert.equal(shown.length + rest.length, MGMT_DASHBOARD_NAV.length);
  assert.equal(focusSections(["concierge", "director"]), null, "a director sees every section");
});

test("role sections exist, no page is listed twice, tabs stay short", () => {
  const titles = new Set(MGMT_DASHBOARD_NAV.map((g) => g.title));
  for (const list of Object.values(ROLE_SECTIONS)) for (const t of list) assert.ok(titles.has(t), t);
  for (const nav of [MGMT_DASHBOARD_NAV, DEV_DASHBOARD_NAV]) {
    const hrefs = nav.flatMap((g) => g.items.map((i) => i.href));
    assert.equal(new Set(hrefs).size, hrefs.length);
    for (const g of nav) assert.ok(g.items.filter((i) => !i.more).length <= 6, g.title);
  }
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

test("a Development OS role starts in its own cabinet and loses no page", () => {
  const { groups, focus } = devNavFor(DEV_DASHBOARD_NAV, ["sales_manager"], "sales_manager");
  assert.equal(groups[0].items[0].href, "/development-os/cabinets/sales-manager");
  assert.deepEqual(focus, ["Home", "Sales", "Marketing"]);
  const all = (nav: typeof groups) => nav.flatMap((g) => g.items.map((i) => i.href)).sort();
  assert.deepEqual(all(groups), all(DEV_DASHBOARD_NAV).filter((h) => !h.endsWith("/my-cabinet")));
  assert.equal(devNavFor(DEV_DASHBOARD_NAV, ["sales_manager", "admin"], "admin").focus, null);
});

test("each staff role gets its first screen", () => {
  assert.equal(roleHomeFor(["housekeeper"]), "field");
  assert.equal(roleHomeFor(["director"]), null);
  assert.equal(roleHomeFor(["concierge", "super_admin"]), null);
  const lead = roleHomeFor(["housekeeping_supervisor", "housekeeper"]);
  assert.ok(lead && lead !== "field");
  assert.equal(lead.sections[0], "cleaning");
});

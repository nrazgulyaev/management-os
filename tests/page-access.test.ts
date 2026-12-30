import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { accessKeyFor, PAGE_RULES } from "../src/config/navigation/page-access";
import { hiddenInMenu, ROLE_HIDDEN, shortMenu } from "../src/config/navigation/role-sections";
import { MGMT_DASHBOARD_NAV } from "../src/config/navigation/management";
import { hasPermission, INTERNAL_ROLES, isFieldOnly, ROLE_CAPABILITIES, type CurrentUserContext, type RoleKey } from "../src/features/auth/permission-matrix";
import { defaultAccess, isPermissionKey, MATRIX_CABINETS } from "../src/features/keystone/matrix";
import { roleHomeFor } from "../src/features/workspace/role-home";

const DASHBOARD = "src/app/(dashboard)/dashboard";
const as = (...roles: RoleKey[]): CurrentUserContext => ({ mode: "live", appUser: null, roles, isInternal: true, isSuperAdmin: false });
const opens = (role: RoleKey, href: string) => {
  const key = accessKeyFor(href);
  return key === null || (isPermissionKey(key) ? hasPermission(as(role), key) : defaultAccess(key, role));
};
const menuOf = (role: RoleKey) => MGMT_DASHBOARD_NAV.flatMap((g) => g.items.map((i) => i.href)).filter((h) => opens(role, h));

/** Sections open to the whole office, or that check the person inside the page. */
const OPEN = new Set(["attention", "demo", "digests", "export-brief", "inbox", "investors", "notifications", "owner", "settings", "setup", "tasks"]);

test("every section of the dashboard has a rule and a layout that applies it", () => {
  for (const e of readdirSync(DASHBOARD, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith("_") || OPEN.has(e.name)) continue;
    const layout = `${DASHBOARD}/${e.name}/layout.tsx`;
    assert.ok(existsSync(layout), `${e.name} has no layout: add one with sectionGate and a rule in page-access.ts`);
    assert.match(readFileSync(layout, "utf8"), /sectionGate\(|requireCabinetAccess\(/, e.name);
    assert.ok(accessKeyFor(`/dashboard/${e.name}`), `${e.name} has no rule in page-access.ts`);
  }
});

test("rules name cabinets and permissions that exist; the longest address wins", () => {
  const cabinets = new Set(MATRIX_CABINETS.map((c) => c.key));
  for (const r of PAGE_RULES) assert.ok(isPermissionKey(r.key) ? ROLE_CAPABILITIES[r.key] : cabinets.has(r.key), r.key);
  assert.equal(accessKeyFor("/dashboard/bookings/123"), "bookings");
  assert.equal(accessKeyFor("/dashboard/bookings/rates/1"), "pricing");
  assert.equal(accessKeyFor("/dashboard/owners"), "owners");
  assert.equal(accessKeyFor("/dashboard/owner-stays"), "owner_stay.read");
  assert.equal(accessKeyFor("/dashboard/tasks"), null);
});

test("cleaner, gardener and guard work in the phone app only", () => {
  for (const role of ["housekeeper", "groundskeeper", "security"] as RoleKey[]) {
    assert.ok(INTERNAL_ROLES.includes(role));
    assert.equal(roleHomeFor([role]), "field");
    assert.ok(isFieldOnly(as(role)));
    for (const p of ["guests.read", "bookings.read", "documents.read", "finance.read", "payroll.read", "owners.read"]) assert.equal(hasPermission(as(role), p), false, `${role} ${p}`);
    for (const p of ["operations.write", "attachments.write"]) assert.ok(hasPermission(as(role), p), `${role} ${p}`);
  }
  assert.equal(isFieldOnly(as("housekeeper", "concierge")), false);
  assert.equal(isFieldOnly(as("technician")), false);
  assert.equal(isFieldOnly({ mode: "demo", roles: [] }), false);
});

test("general manager sees salaries but changes none; no owner statements and access of others", () => {
  const menu = menuOf("operations_manager");
  for (const h of ["/dashboard/bookings", "/dashboard/channels", "/dashboard/procurement/orders", "/dashboard/inventory/suppliers", "/dashboard/documents", "/dashboard/finance/expenses", "/dashboard/payroll", "/dashboard/utilities/readings"]) assert.ok(menu.includes(h), h);
  for (const h of ["/dashboard/finance/statements", "/dashboard/settings", "/dashboard/audit"]) assert.ok(!menu.includes(h), h);
  assert.ok(hasPermission(as("operations_manager"), "finance.record_expense"));
  for (const p of ["finance.write", "finance.approve_payout"]) assert.ok(!hasPermission(as("operations_manager"), p), p);
  assert.equal(accessKeyFor("/dashboard/payroll/new"), "finance.write");
});

test("accountant prepares and records; money leaves only with the owner's approval", () => {
  const menu = menuOf("accountant");
  for (const h of ["/dashboard/payroll", "/dashboard/finance/taxes", "/dashboard/finance/statements", "/dashboard/procurement/orders", "/dashboard/utilities"]) assert.ok(menu.includes(h), h);
  for (const p of ["finance.write", "finance.prepare_statement", "procurement.approve", "utilities.pay", "documents.write"]) assert.ok(hasPermission(as("accountant"), p), p);
  for (const p of ["finance.issue_statement", "finance.approve_payout", "finance.close_period", "procurement.write", "users.write"]) assert.ok(!hasPermission(as("accountant"), p), p);
});

test("concierge sees guests, not the company's money or papers", () => {
  const menu = menuOf("concierge");
  for (const h of ["/dashboard/front-office", "/dashboard/bookings", "/dashboard/guests", "/dashboard/concierge", "/dashboard/guest-services/orders", "/dashboard/readiness"]) assert.ok(menu.includes(h), h);
  for (const h of ["/dashboard/finance", "/dashboard/payroll", "/dashboard/owners", "/dashboard/documents", "/dashboard/procurement/orders", "/dashboard/utilities", "/dashboard/jobs", "/dashboard/settings"]) assert.ok(!menu.includes(h), h);
});

test("the concierge has a short menu, and every page in it opens", () => {
  const menu = shortMenu(["concierge"])!;
  const listed = new Set(MGMT_DASHBOARD_NAV.flatMap((g) => g.items.map((i) => i.href)));
  for (const h of menu) assert.ok(listed.has(h) && opens("concierge", h), h);
  assert.equal(shortMenu(["concierge", "accountant"]), null);
  assert.equal(shortMenu(["operations_manager"]), null);
});

test("the company's own subscription is offered only to those who may see it", () => {
  for (const r of ["super_admin", "director", "finance_manager"] as RoleKey[]) assert.ok(menuOf(r).includes("/dashboard/billing"), r);
  for (const r of ["operations_manager", "concierge", "accountant"] as RoleKey[]) assert.ok(!menuOf(r).includes("/dashboard/billing"), r);
});

test("the general manager's menu leaves out technical pages", () => {
  for (const h of ROLE_HIDDEN.operations_manager!) {
    assert.ok(menuOf("operations_manager").includes(h), `${h} is no longer in the menu tree: drop it from ROLE_HIDDEN`);
    assert.ok(hiddenInMenu(["operations_manager"], h), h);
    assert.ok(!hiddenInMenu(["operations_manager", "super_admin"], h), h);
    assert.ok(!hiddenInMenu(["super_admin"], h), h);
  }
  assert.ok(!hiddenInMenu([], "/dashboard/jobs"));
});

test("only those who may see billing can change the plan", () => {
  for (const r of ["portal", "checkout"]) assert.match(readFileSync(`src/app/api/billing/${r}/route.ts`, "utf8"), /hasPermission\([^;]*"billing\.read"\)/, r);
});

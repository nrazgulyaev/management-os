/**
 * The channel screens' dialogs open and render without a page error. Nothing is
 * confirmed, so nothing is changed or sent. Needs a signed-in server on the
 * Playwright base URL; the stop dialog also needs a company with a connection.
 */
import { test, expect } from "@playwright/test";

const CASES = [
  { name: "Connect villa", route: "/dashboard/channels", button: "Connect villa", title: "Connect a villa to a channel" },
  { name: "Emergency stop", route: "/dashboard/channels/status", button: "Emergency stop: all villas", title: "Stop sending for the whole company?" },
  { name: "New villa type", route: "/dashboard/channels/types", button: "New type", title: "Sell villas as one type" },
];

for (const c of CASES) {
  test(c.name, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(c.route);
    await page.getByRole("button", { name: c.button }).first().click();
    await expect(page.getByRole("dialog").getByText(c.title)).toBeVisible();
    await page.getByRole("button", { name: /Cancel|Close/ }).first().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

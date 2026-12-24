/**
 * The stay tax and guest registration dialogs open and render without a page error.
 * Nothing is saved. Needs a signed-in admin with the tool switched on; the guest
 * dialog needs REGISTRATION_URL (a booking's registration page).
 */
import { test, expect } from "@playwright/test";

const CASES = [
  { name: "Add a tax", url: "/dashboard/finance/taxes/stay", button: "Add a tax", title: "Add a tax" },
  { name: "Guest details", url: process.env.REGISTRATION_URL, button: "Add a guest", title: "Guest details" },
];

for (const c of CASES) {
  test(c.name, async ({ page }) => {
    test.skip(!c.url, "no booking given");
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(c.url!);
    await page.getByRole("button", { name: c.button }).first().click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: c.title })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

/**
 * The refund dialogs open and render without a page error. Nothing is sent. Needs a
 * signed-in finance user and, on the given payment pages, a paid deposit
 * (REFUND_DEPOSIT_URL) and a refund that waits to be sent by hand (REFUND_BY_HAND_URL).
 */
import { test, expect } from "@playwright/test";

const CASES = [
  { name: "Return money", url: process.env.REFUND_DEPOSIT_URL, button: "Return money", title: "Return money" },
  { name: "Sent by hand", url: process.env.REFUND_BY_HAND_URL, button: "I sent the money", title: "I sent the money" },
];

for (const c of CASES) {
  test(c.name, async ({ page }) => {
    test.skip(!c.url, "no payment page given");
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

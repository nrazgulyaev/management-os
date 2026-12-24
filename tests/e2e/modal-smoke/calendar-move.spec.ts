/**
 * The "change booking" dialog of the working calendar opens and renders without
 * a page error. Nothing is confirmed. Needs a signed-in server on the Playwright
 * base URL and a company with the new calendar on and a booking that can move.
 */
import { test, expect } from "@playwright/test";

test("Change booking", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/dashboard/bookings/calendar");
  await page.locator('.lc-stay[data-kind="booking"]:has(.lc-stretch)').last().click();
  const checkOut = page.getByLabel("Check-out");
  const next = new Date(Date.parse(await checkOut.inputValue()) + 86_400_000).toISOString().slice(0, 10);
  await checkOut.fill(next);
  await page.getByRole("button", { name: "Check and see the price" }).click();
  await expect(page.getByRole("dialog").getByText(/^Change the booking of/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: /Cancel|Close/ }).last().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});

/**
 * The platform payout dialogs open and render without a page error. Nothing is saved.
 * Needs a signed-in finance user on the Playwright base URL and a company with platform
 * payouts switched on; PAYOUT_ID is one of its payouts with an open line.
 */
import { test, expect, type Page } from "@playwright/test";

const payout = process.env.PAYOUT_ID;

async function opens(page: Page, path: string, trigger: string, title: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(path);
  await page.getByTestId(trigger).filter({ visible: true }).first().click();
  await expect(page.getByRole("dialog").getByText(title).first()).toBeVisible();
  await page.getByRole("button", { name: /^(Cancel|Close)$/ }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
}

test.describe("platform payout dialogs", () => {
  test.skip(!payout, "set PAYOUT_ID to a payout of the signed-in company");
  const list = "/dashboard/finance/payout-matching";

  test("upload", ({ page }) => opens(page, list, "payout-upload-trigger", "Upload payout report"));
  test("matching rules", ({ page }) => opens(page, list, "payout-settings-trigger", "Matching rules"));
  test("resolve a line on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await opens(page, `${list}/${payout}`, "payout-line-resolve-trigger", "Resolve this line");
  });
});

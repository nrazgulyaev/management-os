/**
 * The guest inbox dialogs open and render without a page error. Nothing is
 * confirmed, so nothing is changed or sent. Needs a signed-in server on the
 * Playwright base URL, a company with the guest inbox switched on and one
 * messaging conversation with a guest message and no booking (INBOX_THREAD_ID).
 */
import { test, expect, type Page } from "@playwright/test";

const thread = process.env.INBOX_THREAD_ID;

async function opens(page: Page, trigger: string, title: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/dashboard/inbox?status=all&c=thread:${thread}`);
  await page.getByTestId(trigger).filter({ visible: true }).first().click();
  await expect(page.getByRole("dialog").getByText(title).first()).toBeVisible();
  await page.getByRole("button", { name: /Cancel|Close/ }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
}

test.describe("guest inbox dialogs", () => {
  test.skip(!thread, "set INBOX_THREAD_ID to a conversation of the signed-in company");

  test("saved replies", ({ page }) => opens(page, "inbox-saved-replies-edit-trigger", "Saved replies"));
  test("create task", ({ page }) => opens(page, "inbox-task-create-trigger", "Create task"));
  test("link a booking", ({ page }) => opens(page, "inbox-booking-link-edit-trigger", "Link a booking"));
  test("booking and tasks on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await opens(page, "inbox-context-edit-trigger", "Booking & tasks");
  });
});

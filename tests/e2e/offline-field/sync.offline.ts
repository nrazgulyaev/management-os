// Offline field work in a real browser: nothing lost, nothing applied twice.
import { test, expect, type Page } from "@playwright/test";
import {
  sql, seed, signIn, signOut, expireSession, hydrated, swReady, offlineReady, answer, itemCard, banner, expectWaiting,
  deviceQueue, goOffline, itemResults, count, inspectionUrl, punchUrl, proxy, PROXY_PORT, type ProxyState, type World,
} from "./world";


const receipts = (w: World) => count(sql`select count(*)::int n from field_op_receipts where organization_id = ${w.orgId}`);
const snagRows = (w: World, description: string) => sql`select id, status from punch_items where organization_id = ${w.orgId} and description = ${description}`;
const isAction = (r: { method(): string; headers(): Record<string, string> }) => r.method() === "POST" && !!r.headers()["next-action"];

/** Open a field page and wait until it can be used offline. */
async function open(page: Page, url: string) {
  await page.goto(url);
  await hydrated(page);
  await swReady(page);
  await offlineReady(page);
}

async function queueInspection(page: Page) {
  await answer(page, "Pool clean", "Fail");
  await answer(page, "Pool clean", "Pass");
  await answer(page, "Kitchen clean", "Fail");
  const note = itemCard(page, "Kitchen clean").getByPlaceholder("Note (what is wrong?)");
  await note.fill("Grease on hob");
  await note.blur();
  await answer(page, "Garden tidy", "N/A");
}

async function addSnags(page: Page, lines: string[]) {
  await page.getByPlaceholder(/Master bath \| Cracked tile/).fill(lines.join("\n"));
  await page.getByRole("button", { name: "Add all" }).click();
  await expect(page.getByText(/saved on this device/i).first()).toBeVisible();
}

const snagRow = (page: Page, text: string) => page.locator("tr", { hasText: text });

test("inspection: offline changes survive a reload and arrive once, in order", async ({ page, context, browserName }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, inspectionUrl(w)); // visited ONCE while online
  await goOffline(context, page);
  await queueInspection(page);
  await expectWaiting(page, 3); // newer answer per item replaces the older one
  await page.getByRole("button", { name: "Finish inspection" }).click();
  await expectWaiting(page, 4);

  // Playwright WebKit cannot navigate while offline (see the server-unreachable test).
  if (browserName !== "webkit") {
    await page.reload();
    await hydrated(page);
  }
  await expectWaiting(page, 4);
  await expect(itemCard(page, "Kitchen clean").getByRole("button", { name: "Fail", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByPlaceholder("Note (what is wrong?)")).toHaveValue("Grease on hob");
  expect(await itemResults(w)).toEqual(["pending", "pending", "pending"]);

  await context.setOffline(false);
  await expect(page.getByText(/^(Passed|Not passed)$/)).toBeVisible({ timeout: 45_000 });
  await expectWaiting(page, 0);
  expect(await itemResults(w)).toEqual(["pass", "fail", "na"]);
  expect(await receipts(w)).toBe(4);
  expect((await deviceQueue(page)).ops).toEqual([]);
});

test("a queue refresh while typing does not wipe the note", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, inspectionUrl(w));
  await goOffline(context, page);
  await answer(page, "Kitchen clean", "Fail");
  const note = itemCard(page, "Kitchen clean").getByPlaceholder("Note (what is wrong?)");
  await note.pressSequentially("Half typed");
  // Another change lands (another tab, the 30 s poll): the queue is re-read.
  await answer(page, "Garden tidy", "Pass");
  await expect(note).toHaveValue("Half typed");
  await note.focus();
  await page.evaluate(() => window.dispatchEvent(new Event("arconique:photo-queue-changed")));
  await page.waitForTimeout(500);
  await expect(note).toHaveValue("Half typed");
});

test("punch list: offline changes survive a reload and arrive once, in order", async ({ page, context, browserName }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, punchUrl(w));
  await goOffline(context, page);
  await addSnags(page, ["Bath | Offline snag one | tiling", "Kitchen | Offline snag two | carpentry"]);
  await expectWaiting(page, 2);
  await snagRow(page, "Cracked tile").getByRole("button", { name: "Start" }).click();
  await snagRow(page, "Cracked tile").getByRole("button", { name: "Ready for review" }).click();
  await expectWaiting(page, 4);

  if (browserName !== "webkit") {
    await page.reload();
    await hydrated(page);
  }
  await expectWaiting(page, 4);
  await expect(snagRow(page, "Cracked tile").getByRole("button", { name: "Accept and close" })).toBeVisible();

  await context.setOffline(false);
  await expectWaiting(page, 0);
  expect(await snagRows(w, "Offline snag one")).toHaveLength(1);
  expect(await snagRows(w, "Offline snag two")).toHaveLength(1);
  expect((await snagRows(w, "Cracked tile"))[0].status).toBe("ready_for_review");
  expect(await receipts(w)).toBe(4);
  await expect(snagRow(page, "Offline snag one")).toBeVisible();
});

test("reply lost after the server processed the request: the retry does not duplicate", async ({ browser }) => {
  const w = await seed();
  const state: ProxyState = {};
  const server = await proxy(state);
  const context = await browser.newContext({ baseURL: `http://localhost:${PROXY_PORT}` });
  const page = await context.newPage();
  try {
    await signIn(page, w.a);
    await open(page, punchUrl(w));
    await goOffline(context, page);
    await addSnags(page, ["Bath | Lost reply snag | tiling"]);
    await snagRow(page, "Cracked tile").getByRole("button", { name: "Start" }).click();
    await expectWaiting(page, 2);

    state.dropReplies = 1;
    await context.setOffline(false);
    await expect.poll(() => state.dropped).toBe(1);
    await expectWaiting(page, 0); // retries by itself after the backoff
    expect(await snagRows(w, "Lost reply snag")).toHaveLength(1);
    expect((await snagRows(w, "Cracked tile"))[0].status).toBe("in_progress");
    expect(await receipts(w)).toBe(2);
  } finally {
    await context.close();
    server.closeAllConnections();
    server.close();
  }
});

test("server unreachable: a visited page reopens from the device and the queue arrives later", async ({ browser }) => {
  const w = await seed();
  const state: ProxyState = {};
  const server = await proxy(state);
  const context = await browser.newContext({ baseURL: `http://localhost:${PROXY_PORT}` });
  const page = await context.newPage();
  try {
    await signIn(page, w.a);
    await open(page, inspectionUrl(w));
    state.down = true;
    await answer(page, "Pool clean", "Pass");
    await answer(page, "Kitchen clean", "Fail");
    // The button flips before the write lands; the banner count is what says "saved".
    await expectWaiting(page, 2);
    await page.reload();
    await hydrated(page);
    await expectWaiting(page, 2);
    await expect(itemCard(page, "Kitchen clean").getByRole("button", { name: "Fail", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(await itemResults(w)).toEqual(["pending", "pending", "pending"]);
    state.down = false;
    await page.reload();
    await hydrated(page);
    // The database, not the banner: "nothing waiting" is also true before the banner appears.
    await expect.poll(() => itemResults(w)).toEqual(["pass", "fail", "pending"]);
    await expectWaiting(page, 0);
    expect(await receipts(w)).toBe(2);
  } finally {
    await context.close();
    server.closeAllConnections();
    server.close();
  }
});

test("server rejects one item: the user is told and later items still sync", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, punchUrl(w));
  await goOffline(context, page);
  await snagRow(page, "Cracked tile").getByRole("button", { name: "Start" }).click();
  await addSnags(page, ["Bath | Queued after the conflict | tiling"]);
  await snagRow(page, "Loose handle").getByRole("button", { name: "Start" }).click();
  await expectWaiting(page, 3);
  await sql`update punch_items set status = 'closed' where id = ${w.snags[0].id}`; // someone else closed it

  await context.setOffline(false);
  await expect(banner(page)).toContainText("1 could not sync");
  await expect(banner(page)).toContainText("Cannot move a closed snag to in progress");
  await expectWaiting(page, 0);
  expect(await snagRows(w, "Queued after the conflict")).toHaveLength(1);
  expect((await snagRows(w, "Loose handle"))[0].status).toBe("in_progress");
  expect((await snagRows(w, "Cracked tile"))[0].status).toBe("closed");
  await page.reload();
  await expect(banner(page)).toContainText("1 could not sync");
  await banner(page).getByRole("button", { name: "Discard failed" }).click();
  await expect(banner(page)).toHaveCount(0);
});

test("session expires while offline: nothing is discarded and it syncs after sign-in", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, inspectionUrl(w));
  await goOffline(context, page);
  await queueInspection(page);
  await expectWaiting(page, 3);
  await expireSession(w.a);
  await context.setOffline(false);
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.dispatchEvent(new Event("online"))).catch(() => undefined);
    await page.waitForTimeout(1500);
  }
  expect(await itemResults(w)).toEqual(["pending", "pending", "pending"]);
  const q = await deviceQueue(page);
  expect(q.ops).toHaveLength(3);
  expect(q.ops.filter((o) => o.failed)).toEqual([]);
  await expect(banner(page).getByRole("link", { name: "Sign in to send it" })).toHaveAttribute("href", /^\/login\?next=/);

  await context.clearCookies();
  await signIn(page, w.a);
  await page.goto(inspectionUrl(w));
  await expect.poll(() => itemResults(w), { timeout: 45_000 }).toEqual(["pass", "fail", "na"]);
  expect(await receipts(w)).toBe(3);
});

test("shared device: the next user cannot send or see the previous user's work", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, punchUrl(w));
  await open(page, inspectionUrl(w));
  await goOffline(context, page);
  await queueInspection(page);
  await expectWaiting(page, 3);
  await page.goto("about:blank"); // A closes the page before signal returns
  await context.setOffline(false);
  await page.goto("/dashboard");
  await signOut(page);

  await signIn(page, w.b);
  await page.goto(inspectionUrl(w));
  await hydrated(page);
  await page.waitForTimeout(3000);
  expect(await itemResults(w)).toEqual(["pending", "pending", "pending"]);
  await expect(page.getByText(/waiting to sync|could not sync/)).toHaveCount(0);
  expect((await deviceQueue(page)).ops).toHaveLength(3);

  // Offline, B must not be served pages A was looking at.
  await page.goto("about:blank");
  await goOffline(context, page);
  await page.goto(punchUrl(w)).catch(() => undefined);
  await expect(page.getByText("Ayu")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add all" })).toHaveCount(0);
  await context.setOffline(false);

  await page.goto("/dashboard");
  await signOut(page);
  await signIn(page, w.a);
  await page.goto(inspectionUrl(w));
  await expect.poll(() => itemResults(w), { timeout: 45_000 }).toEqual(["pass", "fail", "na"]);
});

test("expired session then another user signs in: no cached pages of the first user", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, punchUrl(w));
  await page.reload();
  await expireSession(w.a);
  await context.clearCookies();
  await signIn(page, w.b);
  await page.goto("about:blank");
  await goOffline(context, page);
  await page.goto(punchUrl(w)).catch(() => undefined);
  await expect(page.getByRole("button", { name: "Add all" })).toHaveCount(0);
});

test("two tabs open while syncing: exactly once, in order", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, punchUrl(w));
  const tab2 = await context.newPage();
  await open(tab2, punchUrl(w));
  await goOffline(context, page);
  await addSnags(page, Array.from({ length: 5 }, (_, i) => `Bath | Two tab snag ${i} | tiling`));
  await snagRow(page, "Cracked tile").getByRole("button", { name: "Start" }).click();
  await snagRow(page, "Cracked tile").getByRole("button", { name: "Ready for review" }).click();
  await expectWaiting(page, 7);
  await expectWaiting(tab2, 7);
  await context.route("**/*", async (route) => {
    if (isAction(route.request())) await new Promise((r) => setTimeout(r, 250));
    return route.fallback();
  });
  await context.setOffline(false);
  await expectWaiting(page, 0);
  await expectWaiting(tab2, 0);
  for (let i = 0; i < 5; i++) expect(await snagRows(w, `Two tab snag ${i}`)).toHaveLength(1);
  expect((await snagRows(w, "Cracked tile"))[0].status).toBe("ready_for_review");
  expect(await receipts(w)).toBe(7);
  const codes = await sql`select description from punch_items where organization_id = ${w.orgId} and client_op_id is not null order by created_at`;
  expect(codes.map((c) => c.description)).toEqual(Array.from({ length: 5 }, (_, i) => `Two tab snag ${i}`));
});

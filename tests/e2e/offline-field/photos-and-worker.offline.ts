// Photos queued offline, and the service worker itself (upgrade from v1, offline open).
import { createServer, request, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { APP_PORT } from "./env.mjs";
import {
  sql, FAKE, seed, signIn, signOut, hydrated, swReady, offlineReady, itemCard, expectWaiting, deviceQueue, goOffline, count,
  answer, inspectionUrl, punchUrl,
} from "./world";


/** A JPEG-labelled file of exactly `size` bytes with recognisable content. */
const file = (name: string, size: number, fill: number) => ({ name, mimeType: "image/jpeg", buffer: Buffer.alloc(size, fill) });
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const uploads = async () => (await (await fetch(`${FAKE}/__ctl/uploads`)).json()) as Record<string, { size: number; sha256: string }>;

async function open(page: Page, url: string) {
  await page.goto(url);
  await hydrated(page);
  await swReady(page);
  await offlineReady(page);
}

test("inspection photo retaken offline: the last one wins, after a reload", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, inspectionUrl(w));
  await goOffline(context, page);
  await answer(page, "Pool clean", "Pass");
  const input = itemCard(page, "Pool clean").locator('input[type="file"]');
  for (const fill of [1, 2, 3, 4]) {
    await input.setInputFiles(file(`p${fill}.jpg`, 2000 + fill, fill));
    await expect.poll(async () => (await deviceQueue(page)).photos.length).toBeGreaterThan(0);
    await page.waitForTimeout(150);
  }
  await expectWaiting(page, 2); // one answer + one photo
  await page.reload();
  await hydrated(page);
  await expectWaiting(page, 2);
  await context.setOffline(false);
  await expectWaiting(page, 0);
  const [it] = await sql`select photo_path from inspection_items where id = ${w.items[0]}`;
  const stored = (await uploads())[`task-attachments/${it.photo_path}`];
  expect(stored?.sha256).toBe(sha(file("", 2004, 4).buffer));
});

test("large punch photo queued offline arrives whole, once; an oversized one is reported", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, `/development-os/punch-list/${w.snags[0].id}`);
  await goOffline(context, page);
  const input = page.locator('input[type="file"]').first();
  const big = file("big.jpg", 9 * 1024 * 1024, 7);
  await input.setInputFiles(big);
  await expectWaiting(page, 1);
  await input.setInputFiles(file("huge.jpg", 11 * 1024 * 1024, 8));
  await expect(page.getByText(/huge\.jpg: over 10 MB/)).toBeVisible();
  await page.reload();
  await hydrated(page);
  await expectWaiting(page, 1);
  await context.setOffline(false);
  await expectWaiting(page, 0);
  expect(await count(sql`select count(*)::int n from punch_item_photos where punch_item_id = ${w.snags[0].id}`)).toBe(1);
  const [d] = await sql`select storage_bucket, storage_path, size_bytes::int as size from documents where entity_id = ${w.snags[0].id}`;
  expect(d.size).toBe(big.buffer.length);
  expect((await uploads())[`${d.storage_bucket}/${d.storage_path}`]?.sha256).toBe(sha(big.buffer));
});

test("oversized photo on a snag created offline is reported, not silently dropped", async ({ page, context }) => {
  const w = await seed();
  await signIn(page, w.a);
  await open(page, punchUrl(w));
  await goOffline(context, page);
  await page.getByPlaceholder(/Master bath \| Cracked tile/).fill("Bath | Snag with photos | tiling");
  await page.getByRole("button", { name: "Add all" }).click();
  const pending = page.locator("div.flex-wrap", { hasText: "Snag with photos" }).filter({ hasText: "Add photo" }).last();
  await pending.locator('input[type="file"]').setInputFiles([file("ok.jpg", 5000, 1), file("huge.jpg", 11 * 1024 * 1024, 2)]);
  await expect(page.getByText(/huge\.jpg: over 10 MB/)).toBeVisible();
  await context.setOffline(false);
  await expectWaiting(page, 0);
  expect(await count(sql`select count(*)::int n from punch_item_photos ph join punch_items p on p.id = ph.punch_item_id where p.organization_id = ${w.orgId}`)).toBe(1);
});

test("site photo queued by one user is not uploaded by the next user of the device", async ({ page, context }) => {
  const w = await seed();
  const url = "/development-os/operations/site-reports/quick-photo";
  await signIn(page, w.a);
  await open(page, url);
  await goOffline(context, page);
  await page.locator('input[type="file"]').setInputFiles(file("site.jpg", 4000, 5));
  await page.getByRole("button", { name: "Submit photo" }).click();
  await expect.poll(async () => (await deviceQueue(page)).photos.length).toBe(1);
  await page.goto("about:blank");
  await context.setOffline(false);
  await page.goto("/dashboard");
  await signOut(page);
  await signIn(page, w.b);
  await page.goto(url);
  await hydrated(page);
  await page.waitForTimeout(4000);
  const docs = () => count(sql`select count(*)::int n from documents where organization_id = ${w.orgId}`);
  expect(await docs()).toBe(0);
  expect((await deviceQueue(page)).photos).toHaveLength(1);
  await page.goto("/dashboard");
  await signOut(page);
  await signIn(page, w.a);
  await page.goto(url);
  await expect.poll(docs, { timeout: 45_000 }).toBe(1);
  expect((await sql`select uploaded_by from documents where organization_id = ${w.orgId}`)[0].uploaded_by).toBe(w.a.id);
});

// A tiny proxy in front of the app, so the test can serve the old v1 worker first.
function proxy(port: number, state: { sw: string | null }): Promise<Server> {
  const s = createServer((req, res) => {
    if (req.url === "/sw.js" && state.sw) {
      res.writeHead(200, { "content-type": "application/javascript", "cache-control": "no-store" });
      return res.end(state.sw);
    }
    const up = request({ host: "localhost", port: APP_PORT, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  return new Promise((ok) => s.listen(port, () => ok(s)));
}

test("an updated worker replaces the v1 cache, keeps the queue, and visited pages open offline", async ({ browser }) => {
  const w = await seed();
  const port = APP_PORT + 2;
  const state: { sw: string | null } = { sw: readFileSync(path.join(__dirname, "sw-v1.fixture.js"), "utf8") };
  const server = await proxy(port, state);
  const context = await browser.newContext({ baseURL: `http://localhost:${port}` });
  const page = await context.newPage();
  try {
    await signIn(page, w.a);
    // The old worker cannot store a page on request, so no offlineReady here.
    await page.goto(punchUrl(w));
    await hydrated(page);
    await swReady(page);
    await page.reload();
    const names = () => page.evaluate(() => caches.keys());
    await expect.poll(names).toContain("arconique-v1-dynamic");
    await goOffline(context, page);
    await page.getByPlaceholder(/Master bath \| Cracked tile/).fill("Bath | Survives the upgrade | tiling");
    await page.getByRole("button", { name: "Add all" }).click();
    await expectWaiting(page, 1);

    state.sw = null; // deploy: /sw.js is now the current worker
    await context.setOffline(false);
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
    // Chromium activates a waiting worker once the old one is idle: the user
    // leaving the app and coming back.
    await page.goto("about:blank");
    await page.waitForTimeout(3000);
    await page.goto(punchUrl(w));
    await expect.poll(async () => (await names()).filter((n) => /arconique-v[12]-/.test(n)), { timeout: 30_000 }).toEqual([]);

    page.on("console", (m) => { if (!m.text().includes("woff2")) console.log("console", m.text().slice(0, 200)); });
    await page.goto(inspectionUrl(w));
    await page.waitForTimeout(3000);
    console.log(await page.evaluate(async () => { const o: string[] = [location.href, navigator.serviceWorker.controller?.state ?? "none"]; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) if (!r.url.includes("_next")) o.push(n + " " + r.url); return o; }));
    await open(page, inspectionUrl(w)); // a single online visit
    await goOffline(context, page);
    await page.reload();
    await expect(page.getByRole("button", { name: "Finish inspection" })).toBeVisible();
    await hydrated(page);
    await answer(page, "Pool clean", "Pass");
    await context.setOffline(false);
    await expectWaiting(page, 0);
    expect(await count(sql`select count(*)::int n from punch_items where organization_id = ${w.orgId} and description = 'Survives the upgrade'`)).toBe(1);
  } finally {
    await context.close();
    server.closeAllConnections();
    server.close();
  }
});

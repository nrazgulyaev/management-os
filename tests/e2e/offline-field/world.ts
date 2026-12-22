// Seeds a fresh org per test in the LOCAL database, and small browser helpers.
import { randomUUID } from "node:crypto";
import { createServer, request, type Server } from "node:http";
import postgres from "postgres";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { APP_PORT, DATABASE_URL, FAKE_PORT } from "./env.mjs";

export const sql = postgres(DATABASE_URL, { max: 2, idle_timeout: 2, onnotice: () => {} });
export const FAKE = `http://localhost:${FAKE_PORT}`;

export interface User { id: string; email: string }
export interface World {
  orgId: string;
  a: User;
  b: User;
  projectId: string;
  villaId: string;
  inspectionId: string;
  items: string[];
  snags: { id: string; description: string }[];
}

async function user(orgId: string, name: string, tag: string): Promise<User> {
  const authId = randomUUID();
  const email = `${name.toLowerCase()}-${tag}@example.test`;
  await sql`insert into auth.users (id) values (${authId})`;
  const [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${authId}, ${email}, ${name}, ${orgId}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = 'super_admin'`;
  return { id: u.id, email };
}

export async function seed(): Promise<World> {
  const tag = randomUUID().slice(0, 8);
  await sql`insert into roles (key, name, description, is_system) values ('super_admin', 'Super Admin', 'Super Admin', true) on conflict (key) do nothing`;
  const [org] = await sql`insert into organizations (organization_code, name, organization_type, products_enabled) values (${"e2e" + tag}, ${"E2E " + tag}, 'developer', '{mgmt,dev}') returning id`;
  const a = await user(org.id, "Ayu", tag);
  const b = await user(org.id, "Budi", tag);
  const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${org.id}, ${"p-" + tag}, ${"Project " + tag}, 'Uluwatu') returning id`;
  const villaId = await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${proj.id}, ${"v-" + tag}, ${"V-" + tag}, ${randomUUID()}) returning id`;
    return v.id as string;
  });
  const [insp] = await sql`insert into inspections (organization_id, villa_id, template_name, kind, status, inspector_user_id, items_total) values (${org.id}, ${villaId}, 'E2E walk', 'ad_hoc', 'in_progress', ${a.id}, 3) returning id`;
  const items: string[] = [];
  for (const [i, label] of ["Pool clean", "Kitchen clean", "Garden tidy"].entries()) {
    const [it] = await sql`insert into inspection_items (organization_id, inspection_id, area, label, severity, sort_order) values (${org.id}, ${insp.id}, 'Villa', ${label}, 'major', ${i}) returning id`;
    items.push(it.id);
  }
  const snags: World["snags"] = [];
  for (const [i, description] of ["Cracked tile", "Loose handle"].entries()) {
    const [p] = await sql`insert into punch_items (organization_id, project_id, villa_id, code, description, status) values (${org.id}, ${proj.id}, ${villaId}, ${"PL-" + tag + i}, ${description}, 'open') returning id`;
    snags.push({ id: p.id, description });
  }
  return { orgId: org.id, a, b, projectId: proj.id, villaId, inspectionId: insp.id, items, snags };
}

export const inspectionUrl = (w: World) => `/dashboard/operations/inspections/${w.inspectionId}`;
export const punchUrl = (w: World) => `/development-os/punch-list?project=${w.projectId}`;

export async function signIn(page: Page, u: User) {
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(u.email);
  await page.locator('input[name="password"]').fill("any-password-1");
  await page.locator('button[type="submit"].auth-submit').first().click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

export async function signOut(page: Page) {
  await page.evaluate(() => {
    const f = document.createElement("form");
    f.method = "post";
    f.action = "/auth/sign-out";
    document.body.appendChild(f);
    f.submit();
  });
  await page.waitForURL(/\/login/);
}

export async function expireSession(u: User) {
  await fetch(`${FAKE}/__ctl/expire`, { method: "POST", body: JSON.stringify({ email: u.email }) });
}

/** The page must be interactive before clicking (SSR buttons exist before hydration). */
export async function hydrated(page: Page) {
  await page.waitForFunction(() =>
    [...document.querySelectorAll("main button, button.btn, form button")].some((b) => Object.keys(b).some((k) => k.startsWith("__reactProps"))),
  );
}

/** Wait until this page and its build files are stored for offline use (the app does this itself). */
export async function offlineReady(page: Page) {
  // expect.poll, not waitForFunction: the latter does not wait for an async predicate's answer.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          if (!(await caches.match(location.href))) return "page not cached";
          for (const e of performance.getEntriesByType("resource")) {
            if (e.name.includes("/_next/static/") && !(await caches.match(e.name))) return "missing " + e.name;
          }
          return "ready";
        }),
      { timeout: 15_000 },
    )
    .toBe("ready");
}

/** Wait until the service worker controls the page. */
export async function swReady(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        return !!navigator.serviceWorker.controller;
      }),
    )
    .toBe(true);
}

export function itemCard(page: Page, label: string) {
  return page.locator("div.card", { hasText: label });
}

export async function answer(page: Page, label: string, result: "Pass" | "Fail" | "N/A") {
  const btn = itemCard(page, label).getByRole("button", { name: result, exact: true });
  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "true");
}

export const banner = (page: Page) => page.getByRole("status").filter({ hasText: /waiting to sync|could not sync/ });

export async function expectWaiting(page: Page, n: number) {
  if (n === 0) await expect(page.getByText(/waiting to sync/)).toHaveCount(0);
  else await expect(banner(page)).toContainText(`${n} waiting to sync`);
}

/** What is in the on-device queue, straight from IndexedDB. */
export function deviceQueue(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open("arconique-offline", 1);
      r.onupgradeneeded = () => {
        for (const s of ["queue", "photos"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: "id" });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const all = (name: string) =>
      new Promise<Array<Record<string, unknown>>>((res) => {
        const r = db.transaction(name, "readonly").objectStore(name).getAll();
        r.onsuccess = () => res(r.result);
      });
    const ops = await all("queue");
    const photos = await all("photos");
    db.close();
    return {
      ops: ops.map((o) => ({ id: o.id as string, kind: o.kind as string, seq: o.seq as number, owner: o.owner as string, attempts: (o.attempts as number) ?? 0, failed: !!o.failed, lastError: (o.lastError as string) ?? null })),
      photos: photos.map((p) => ({ id: p.id as string, failed: !!p.failed, lastError: (p.lastError as string) ?? null })),
    };
  });
}

export async function goOffline(ctx: BrowserContext, page: Page) {
  await ctx.setOffline(true);
  await page.waitForFunction(() => navigator.onLine === false);
}

export async function itemResults(w: World) {
  const rows = await sql`select result, note from inspection_items where inspection_id = ${w.inspectionId} order by sort_order`;
  return rows.map((r) => r.result as string);
}

export async function count(q: Promise<Array<{ n: string | number }>>) {
  return Number((await q)[0].n);
}

export const PROXY_PORT = APP_PORT + 2;
export interface ProxyState {
  /** Served instead of the app's /sw.js. */
  sw?: string | null;
  /** Server unreachable: every connection is cut. */
  down?: boolean;
  /** Forward this many server actions, then cut the line before the reply. */
  dropReplies?: number;
  dropped?: number;
}

/** A tiny proxy in front of the app, to misbehave the way a real network does. */
export async function proxy(state: ProxyState): Promise<Server> {
  const s = createServer((req, res) => {
    if (state.down) return void req.socket.destroy();
    if (req.url === "/sw.js" && state.sw) {
      res.writeHead(200, { "content-type": "application/javascript", "cache-control": "no-store" });
      return void res.end(state.sw);
    }
    const up = request({ host: "localhost", port: APP_PORT, path: req.url, method: req.method, headers: req.headers }, (r) => {
      if (req.method === "POST" && req.headers["next-action"] && state.dropReplies) {
        state.dropReplies--;
        r.resume();
        // The server has done the work by now; the device never hears back.
        return void r.on("end", () => { state.dropped = (state.dropped ?? 0) + 1; res.socket?.destroy(); });
      }
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  await new Promise<void>((ok) => s.listen(PROXY_PORT, () => ok()));
  return s;
}

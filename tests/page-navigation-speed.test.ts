import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isSignedInHref, pathOf } from "../src/components/navigation/app-link-pure";
import { clearPendingPage, openingPage, startPendingPage } from "../src/components/navigation/pending-page";
import { isWarmUpRequest } from "../src/features/auth/session-gate-pure";

test("automatic prefetch is off only for signed-in pages", () => {
  for (const href of ["/dashboard", "/dashboard/bookings?x=1", "/owner", "/development-os#boq", { pathname: "/platform/users" }]) {
    assert.equal(isSignedInHref(href), true, JSON.stringify(href));
  }
  for (const href of ["/", "/pricing", "/owner-portal", "/book/x", "https://x.test/dashboard", "/field", undefined]) {
    assert.equal(isSignedInHref(href), false, String(href));
  }
  assert.equal(pathOf("/dashboard/bookings?status=all#top"), "/dashboard/bookings");
});

test("next/link resolves to the wrapper, and the wrapper to the real link", () => {
  assert.match(readFileSync("next.config.mjs", "utf8"), /alias\["next\/link\$"\] = path\.join\(__dirname, "src\/components\/navigation\/app-link\.tsx"\)/);
  assert.match(readFileSync("src/components/navigation/app-link.tsx", "utf8"), /from "next\/dist\/client\/app-dir\/link"/);
});

test("the end of an old click does not hide a newer one", () => {
  // no React here: the module keeps its state outside components
  const a = startPendingPage("/a");
  const b = startPendingPage("/b");
  a.end();
  b.end();
  openingPage("/c");
  clearPendingPage();
});

test("only our own sweep passes the auth wall without a session", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  const good = { "x-warm-up": "1", authorization: "Bearer s3cret" };
  assert.equal(isWarmUpRequest("HEAD", h(good), "s3cret"), true);
  assert.equal(isWarmUpRequest("GET", h(good), "s3cret"), false, "a page body must never be served this way");
  assert.equal(isWarmUpRequest("HEAD", h({ ...good, authorization: "Bearer other" }), "s3cret"), false);
  assert.equal(isWarmUpRequest("HEAD", h({ "x-warm-up": "1" }), "s3cret"), false);
  assert.equal(isWarmUpRequest("HEAD", h({ "x-warm-up": "1", authorization: "Bearer " }), undefined), false);
  assert.equal(isWarmUpRequest("HEAD", h({ "x-warm-up": "1", authorization: "Bearer " }), ""), false);
});

test("errors of the keep-warm sweep are not reported, all others are", async () => {
  const Sentry = await import("@sentry/nextjs");
  const { onRequestError } = await import("../src/instrumentation");
  const sent: string[] = [];
  Sentry.init({
    dsn: "http://x@localhost:9/1",
    beforeSend(event) {
      sent.push(event.exception?.values?.[0]?.value ?? "");
      return null;
    },
  });
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "s3cret";
  const context = { routerKind: "App Router", routePath: "/dashboard", routeType: "render" };
  const report = (name: string, method: string, headers: Record<string, string>) =>
    onRequestError(new Error(name), { path: "/dashboard", method, headers }, context);
  try {
    report("sweep", "HEAD", { "x-warm-up": "1", authorization: "Bearer s3cret" });
    report("wrong secret", "HEAD", { "x-warm-up": "1", authorization: "Bearer other" });
    report("person", "GET", { "x-warm-up": "1", authorization: "Bearer s3cret" });
    await Sentry.flush(1000);
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
    await Sentry.close(0);
  }
  assert.deepEqual(sent, ["wrong secret", "person"]);
});

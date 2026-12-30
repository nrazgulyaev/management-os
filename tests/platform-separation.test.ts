/**
 * Three systems on three addresses: what `middleware()` does with a request on
 * each of them, which session cookie counts, and where an account may sign in.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest, type NextResponse } from "next/server";
import { middleware } from "../src/middleware";
import {
  decideLanding,
  pathAfterSignIn,
  wrongPlatformMessage,
  type AccountHome,
} from "../src/features/auth/landing-pure";
import { platformForHost, sessionCookieName } from "../src/lib/platform-hosts";

const M = "management.arconique.com";
const D = "development.arconique.com";
const S = "subscription.arconique.com";
const W = "os.arconique.com";
const APP = "app.arconique.com";

const saved = process.env.NEXT_PUBLIC_SUPABASE_URL;
before(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://projref.supabase.co";
});
after(() => {
  if (saved === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = saved;
});

async function open(host: string, path: string, cookie = ""): Promise<NextResponse> {
  const headers = new Headers({ host });
  if (cookie) headers.set("cookie", cookie);
  return middleware(new NextRequest(`https://${host}${path}`, { headers }));
}
async function goesTo(host: string, path: string, cookie = ""): Promise<string | null> {
  return (await open(host, path, cookie)).headers.get("location");
}
const signedIn = (host: string) => `${sessionCookieName(host)}=x`;

test("each address has its own session cookie", () => {
  const names = [M, D, S, W, APP].map(sessionCookieName);
  assert.equal(new Set(names).size, 5);
  assert.ok(names.every(Boolean));
  assert.equal(sessionCookieName("localhost:3000"), undefined);
  assert.equal(sessionCookieName("x.vercel.app"), undefined);
});

test("signing in on one platform does not open another", async () => {
  assert.equal(await goesTo(M, "/dashboard", signedIn(M)), null);
  assert.match((await goesTo(M, "/dashboard", signedIn(D)))!, /^https:\/\/management\.arconique\.com\/login\?next=/);
  assert.match((await goesTo(D, "/development-os", signedIn(M)))!, /^https:\/\/development\.arconique\.com\/login\?next=/);
  assert.match((await goesTo(S, "/platform", signedIn(M)))!, /^https:\/\/subscription\.arconique\.com\/login\?next=/);
});

test("the old shared session cookie does not sign in anywhere and is removed", async () => {
  const res = await open(M, "/dashboard", "sb-projref-auth-token.0=x; sb-projref-auth-token.1=y");
  assert.match(res.headers.get("location")!, /\/login\?next=/);
  const cleared = res.headers.getSetCookie();
  assert.equal(cleared.length, 2);
  assert.ok(cleared.every((c) => /Domain=\.arconique\.com/i.test(c) && /Max-Age=0/i.test(c)));
});

test("Management OS and Development OS never point at each other", async () => {
  for (const path of ["/development-os", "/development-os/finance", "/investor-portal", "/buyer-portal"]) {
    assert.equal(await goesTo(M, path, signedIn(M)), `https://${M}/`);
  }
  for (const path of ["/dashboard", "/owner", "/field", "/stay/abc"]) {
    assert.equal(await goesTo(D, path, signedIn(D)), `https://${D}/`);
  }
});

test("the front door of a platform is its own home, not marketing", async () => {
  assert.equal(await goesTo(M, "/"), `https://${M}/dashboard`);
  assert.equal(await goesTo(D, "/"), `https://${D}/development-os`);
  assert.equal(await goesTo(S, "/"), `https://${S}/platform`);
  assert.equal(await goesTo(W, "/"), null);
});

test("public pages live on the website, the console on its own address", async () => {
  assert.equal(await goesTo(M, "/pricing?a=1"), `https://${W}/pricing?a=1`);
  assert.equal(await goesTo(S, "/pricing"), `https://${W}/pricing`);
  assert.equal(await goesTo(M, "/platform", signedIn(M)), `https://${S}/platform`);
  assert.equal(await goesTo(W, "/dashboard"), `https://${M}/dashboard`);
});

test("old links on app.arconique.com open on the right platform", async () => {
  assert.equal(await goesTo(APP, "/owner/statements"), `https://${M}/owner/statements`);
  assert.equal(await goesTo(APP, "/stay/tok"), `https://${M}/stay/tok`);
  assert.equal(await goesTo(APP, "/development-os/sales"), `https://${D}/development-os/sales`);
  assert.equal(await goesTo(APP, "/esign/tok"), `https://${D}/esign/tok`);
  assert.equal(await goesTo(APP, "/platform"), `https://${S}/platform`);
  assert.equal(await goesTo(APP, "/login?next=/investor-portal"), `https://${D}/login?next=/investor-portal`);
  assert.equal(await goesTo(APP, "/accept-invitation/tok"), `https://${M}/accept-invitation/tok`);
  assert.equal(await goesTo(APP, "/"), `https://${W}/`);
});

test("calendar feeds, webhooks and the Claude connector stay on app.arconique.com", async () => {
  for (const path of [
    "/api/calendar/x.ics",
    "/.well-known/oauth-protected-resource",
    "/auth/claude-connect?client=1",
    "/login?next=%2Fauth%2Fclaude-connect%3Fclient%3D1",
  ]) {
    assert.equal(await goesTo(APP, path), null, path);
  }
});

test("a password link returns to the platform that asked for it", async () => {
  const link = "/auth/confirm?code=1&next=/reset-password";
  assert.equal(await goesTo(APP, link, "arc_recovery_platform=development"), `https://${D}${link}`);
  assert.equal(await goesTo(APP, link, "arc_recovery_platform=evil"), `https://${M}${link}`);
  assert.equal(await goesTo(APP, link), `https://${M}${link}`);
});

test("localhost and previews render any page", async () => {
  assert.equal(platformForHost("localhost:3000"), null);
  for (const host of ["localhost:3000", "x.vercel.app"]) {
    assert.equal(await goesTo(host, "/development-os", "sb-projref-auth-token=x"), null);
    assert.equal(await goesTo(host, "/dashboard", "sb-projref-auth-token=x"), null);
  }
});

const staffM: AccountHome = { platform: "management", kind: "staff", organizationId: "a" };
const owner: AccountHome = { platform: "management", kind: "owner", organizationId: "a" };
const investor: AccountHome = { platform: "development", kind: "investor" };

test("an account signs in only where it belongs", () => {
  assert.deepEqual(decideLanding("management", [staffM, investor]), { kind: "here", home: staffM });
  assert.deepEqual(decideLanding("development", [staffM, investor]), { kind: "here", home: investor });
  assert.deepEqual(decideLanding("development", [owner]), { kind: "elsewhere", homes: [owner] });
  assert.deepEqual(decideLanding("management", []), { kind: "unknown" });
  assert.deepEqual(decideLanding(null, [owner]), { kind: "here", home: owner });
  assert.match(wrongPlatformMessage("development", [owner]), /Management OS at management\.arconique\.com/);
});

test("clients return only to their own portal", () => {
  assert.equal(pathAfterSignIn(owner, null), "/owner");
  assert.equal(pathAfterSignIn(owner, "/owner/statements?m=1"), "/owner/statements?m=1");
  assert.equal(pathAfterSignIn(owner, "/dashboard"), "/owner");
  assert.equal(pathAfterSignIn(owner, "/ownerx"), "/owner");
  assert.equal(pathAfterSignIn(investor, "/dashboard"), "/investor-portal");
  assert.equal(pathAfterSignIn(staffM, "/dashboard/finance"), "/dashboard/finance");
  assert.equal(pathAfterSignIn(staffM, null), "/dashboard");
});

test("sessions are never shared between addresses again", () => {
  const server = readFileSync("src/lib/supabase/server.ts", "utf8");
  assert.doesNotMatch(server, /\bdomain:/);
  assert.match(server, /sessionCookieName\(/);
  for (const f of ["src/app/(auth)/auth/sign-out/route.ts", "src/features/auth/actions.ts"]) {
    assert.match(readFileSync(f, "utf8"), /signOut\(\{ scope: "local" \}\)/);
  }
});

test("no page of one system links to the other", async () => {
  const { execFileSync } = await import("node:child_process");
  const find = (pattern: string, ...dirs: string[]) => {
    try {
      return execFileSync("grep", ["-rnE", pattern, ...dirs, "--include=*.tsx"], { encoding: "utf8" })
        .split("\n")
        .filter((l) => l && !l.includes("revalidatePath") && !l.includes('scope === "dev"'));
    } catch {
      return []; // grep finds nothing
    }
  };
  const href = (path: string) => `(href[:=]|href=\\{|redirect\\(|push\\().{0,3}["'\`]${path}`;
  assert.deepEqual(find(href("/(development-os|investor-portal|buyer-portal)"), "src/app/(dashboard)", "src/app/(owner)", "src/app/(field)"), []);
  assert.deepEqual(find(href("/(dashboard|owner|field)(/|\"|'|`)"), "src/app/(development-app)", "src/app/(investor-portal)", "src/app/(buyer-portal)", "src/app/(platform-app)"), []);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import {
  buildBuyerInviteLink,
  checkInviteConflict,
  normalizeInviteEmail,
} from "../src/lib/buyer-portal/invite-pure";

test("invite link lands on /auth/confirm with a recovery token and /reset-password next", () => {
  const link = buildBuyerInviteLink("https://app.arconique.com/", "abc+/=123");
  const u = new URL(link);
  assert.equal(u.origin, "https://app.arconique.com");
  assert.equal(u.pathname, "/auth/confirm");
  assert.equal(u.searchParams.get("token_hash"), "abc+/=123");
  assert.equal(u.searchParams.get("type"), "recovery");
  assert.equal(u.searchParams.get("next"), "/reset-password");
});

test("invite email is trimmed and lower-cased", () => {
  assert.equal(normalizeInviteEmail("  Buyer@Example.COM "), "buyer@example.com");
});

test("staff/investor emails and logins of other buyers are refused", () => {
  assert.deepEqual(
    checkInviteConflict({ hasAppUser: true, otherBuyerIdsForAuthUser: [], buyerId: "b1" }),
    { ok: false, reason: "staff_or_investor_account" },
  );
  assert.deepEqual(
    checkInviteConflict({ hasAppUser: false, otherBuyerIdsForAuthUser: ["b2"], buyerId: "b1" }),
    { ok: false, reason: "linked_to_other_buyer" },
  );
  assert.deepEqual(
    checkInviteConflict({ hasAppUser: false, otherBuyerIdsForAuthUser: ["b1"], buyerId: "b1" }),
    { ok: true },
  );
  assert.deepEqual(
    checkInviteConflict({ hasAppUser: false, otherBuyerIdsForAuthUser: [], buyerId: "b1" }),
    { ok: true },
  );
});

test("invite logic is server-only, org-scoped, and the raw-UUID action is gone", () => {
  const src = readFileSync("src/lib/buyer-portal/invite.ts", "utf8");
  assert.match(src, /^import "server-only";/);
  assert.doesNotMatch(src, /^"use server"/m);
  assert.match(src, /eq\(buyers\.organizationId, organizationId\)/);
  const actions = readFileSync("src/lib/development/server/buyers/buyer-actions.ts", "utf8");
  assert.doesNotMatch(actions, /export async function activateBuyerPortalAccess/);
});

test("buyer access gate sits in a layout above the loading boundary", () => {
  const base = "src/app/(buyer-portal)/buyer-portal";
  assert.ok(existsSync(`${base}/(authed)/layout.tsx`));
  assert.ok(existsSync(`${base}/(authed)/loading.tsx`));
  assert.ok(!existsSync(`${base}/loading.tsx`), "a loading.tsx above the gate would stream before the redirect");
  assert.match(readFileSync(`${base}/(authed)/layout.tsx`, "utf8"), /redirect\("\/buyer-portal\/login"\)/);
});

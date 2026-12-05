/**
 * SEC-4 / SEC-5 (Stage 10.7 audit).
 *  SEC-4: /api/whatsapp/webhook used the dry-run provider whenever Twilio
 *         env was unset — including production — and its verifier returned
 *         true, so anyone could inject inbound WhatsApp messages.
 *  SEC-5: webhook subscription server actions had no auth and took
 *         organizationId from the client; signing secrets sat in plaintext.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isSealedSigningSecret,
  openSigningSecret,
  sealSigningSecret,
} from "../src/lib/development/server/webhooks/signing-secret-crypto";

const read = (p: string) => readFileSync(p, "utf8");
const W = "src/lib/development/server/webhooks/";

test("SEC-4: dry-run WhatsApp verifier rejects unsigned webhooks in production", () => {
  const s = read("src/lib/whatsapp/providers/dry-run.ts");
  assert.match(s, /return process\.env\.NODE_ENV !== "production";/);
  assert.doesNotMatch(s, /Promise<boolean> \{\s*return true;/);
});

test("SEC-5: webhook actions take org + author from the session, never the client", () => {
  const s = read(W + "webhook-actions.ts");
  assert.doesNotMatch(s, /organizationId: z\.string\(\)/);
  assert.doesNotMatch(s, /createdBy: z\./);
  assert.match(s, /await requireInternalUser\(\)/);
  for (const fn of ["unsubscribeWebhook", "rotateSigningSecret"]) {
    const body = s.slice(s.indexOf(`export async function ${fn}`));
    assert.match(body.slice(0, 900), /await sessionScope\(\)[\s\S]*ownedBy\(args\.subscriptionId, organizationId\)/, fn);
  }
  assert.match(s, /testFireWebhookForOrg\(\{ subscriptionId: args\.subscriptionId, organizationId \}\)/);
  assert.doesNotMatch(read(W + "webhook-core.ts"), /^"use server"/m);
  assert.match(read("src/app/api/v1/webhooks/test/route.ts"), /organizationId: auth\.organizationId/);
});

test("SEC-5: signing secrets are sealed on write and opened on delivery", () => {
  const s = read(W + "webhook-actions.ts");
  assert.match(s, /signingSecret: sealSigningSecret\(signingSecret\)/);
  assert.match(s, /signingSecret: sealSigningSecret\(next\)/);
  assert.match(read(W + "webhook-dispatcher.ts"), /secret: openSigningSecret\(sub\.signingSecret\)/);
});

test("SEC-5: seal/open round-trips and still reads legacy plaintext rows", () => {
  const raw = "whsec_" + "a".repeat(43);
  const sealed = sealSigningSecret(raw);
  assert.ok(isSealedSigningSecret(sealed));
  assert.ok(!sealed.includes(raw));
  assert.equal(openSigningSecret(sealed), raw);
  assert.notEqual(sealSigningSecret(raw), sealed); // random IV
  assert.equal(openSigningSecret(raw), raw); // legacy row
});

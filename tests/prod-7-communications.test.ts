/**
 * PROD-7 — communications deliver nothing.
 *
 *  - Inbound messaging webhooks pinned every message to ARCONIQUE_DEFAULT and
 *    verified against a global env secret no route passed → every POST 401,
 *    unified inbox could never fill. Now: per-org connections; the one whose
 *    own secret verifies identifies the tenant (routing id breaks ties).
 *  - Messaging service / rule evaluator / credential decrypt were "use server"
 *    RPCs (anonymous message injection into any org, plaintext secret oracle).
 *  - Dev OS notification rules: only 2 of the advertised events were evaluated,
 *    WhatsApp was "not implemented", test send was a placeholder, cron emails
 *    were logged under ARCONIQUE_DEFAULT.
 *  - Push dry-run reported `dispatched`; Cron trust card was green off env.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  credentialRoutingId,
  inboundRoutingIds,
  parseInboundBody,
  pickInboundConnection,
  verificationSecret,
  type OrgMessagingConnection,
} from "../src/lib/messaging/inbound-routing";
import { selectMessagingProvider } from "../src/lib/messaging/select-provider";
import { milestoneDueMatches } from "../src/lib/development/notification-trigger-match";
import type { WhatsAppMetaCloudCredentials } from "../src/lib/messaging/types";

const read = (p: string) => readFileSync(p, "utf8");

function metaCreds(phoneNumberId: string, appSecret: string): WhatsAppMetaCloudCredentials {
  return {
    channel: "whatsapp",
    provider: "meta_cloud",
    accessToken: "t",
    phoneNumberId,
    businessAccountId: "b",
    webhookVerifyToken: "v",
    appSecret,
  };
}

function metaPayload(phoneNumberId: string) {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ value: { metadata: { phone_number_id: phoneNumberId } } }] }],
  };
}

test("inbound: the org whose OWN app secret verifies the Meta signature wins", () => {
  const a: OrgMessagingConnection = { organizationId: "org-a", connectionId: "c1", credentials: metaCreds("111", "secret-a") };
  const b: OrgMessagingConnection = { organizationId: "org-b", connectionId: "c2", credentials: metaCreds("222", "secret-b") };
  const raw = JSON.stringify(metaPayload("222"));
  const sig = "sha256=" + createHmac("sha256", "secret-b").update(raw).digest("hex");

  const verified = [a, b].filter((c) =>
    selectMessagingProvider("whatsapp", c.credentials).verifyWebhook(raw, sig, verificationSecret(c.credentials, "https://x/y")),
  );
  assert.deepEqual(verified.map((c) => c.organizationId), ["org-b"]);
  assert.equal(pickInboundConnection(verified, parseInboundBody(raw)!)?.organizationId, "org-b");

  // A forged signature verifies for nobody.
  const forged = "sha256=" + createHmac("sha256", "wrong").update(raw).digest("hex");
  assert.equal(
    [a, b].filter((c) => selectMessagingProvider("whatsapp", c.credentials).verifyWebhook(raw, forged, verificationSecret(c.credentials, ""))).length,
    0,
  );
});

test("inbound: one Meta app shared by two tenants → the receiving phone_number_id decides", () => {
  const a: OrgMessagingConnection = { organizationId: "org-a", connectionId: "c1", credentials: metaCreds("111", "shared") };
  const b: OrgMessagingConnection = { organizationId: "org-b", connectionId: "c2", credentials: metaCreds("222", "shared") };
  assert.equal(pickInboundConnection([a, b], metaPayload("111"))?.organizationId, "org-a");
  assert.equal(pickInboundConnection([a, b], metaPayload("222"))?.organizationId, "org-b");
  // No routing id → ambiguous → not ingested (never guessed).
  assert.equal(pickInboundConnection([a, b], { entry: [] }), null);
});

test("inbound: Twilio form bodies parse; routing id matches the receiving number", () => {
  const body = parseInboundBody("MessageSid=SM1&From=whatsapp%3A%2B6281&To=whatsapp%3A%2B14155238886&Body=hi")!;
  assert.equal(body.Body, "hi");
  assert.ok(inboundRoutingIds(body).has("14155238886"));
  assert.equal(
    credentialRoutingId({ channel: "whatsapp", provider: "twilio", accountSid: "AC", authToken: "t", fromNumber: "whatsapp:+14155238886" }),
    "14155238886",
  );
  // Twilio signs the full URL; Telegram compares its own webhook secret.
  assert.equal(verificationSecret({ channel: "sms", accountSid: "AC", authToken: "t", fromNumber: "+1" }, "https://h/p"), "https://h/p");
  assert.equal(verificationSecret({ channel: "telegram", botToken: "x", webhookSecret: "tg-secret" }, "u"), "tg-secret");
});

test("webhook handler: no hardcoded tenant, no env secret; per-org lookup", () => {
  const h = read("src/lib/messaging/webhook-handler.ts");
  assert.doesNotMatch(h, /ARCONIQUE_DEFAULT|getOrganizationByCode|secretFromEnv|decryptMessagingCredentials/);
  assert.match(h, /listInboundMessagingConnections\(config\.channel\)/);
  assert.match(h, /pickInboundConnection\(verified, payload\)/);
  for (const c of ["whatsapp", "telegram", "instagram", "messenger", "gmail"]) {
    assert.doesNotMatch(read(`src/app/api/webhooks/messaging/${c}/route.ts`), /secretFromEnv/);
  }
});

test("credentials are server-only; outbound uses the caller's org connection", () => {
  const creds = read("src/lib/messaging/org-credentials.ts");
  assert.match(creds, /^import "server-only";/);
  assert.match(creds, /eq\(oauthConnections\.organizationId, organizationId\)/);
  for (const f of ["src/lib/messaging/service.ts", "src/lib/messaging/rule-evaluator.ts"]) {
    assert.match(read(f), /^import "server-only";/, f);
  }
  const store = read("src/lib/messaging/credentials-store.ts");
  assert.doesNotMatch(store, /export async function (de|en)cryptMessagingCredentials|getRedactedMessagingCredentials/);

  const inbox = read("src/lib/messaging/inbox-actions.ts");
  assert.match(inbox, /sendReplyAction[\s\S]{0,700}await requireInternalUser\(\);[\s\S]{0,100}requireOrgId\(\);[\s\S]{0,200}loadOrgMessagingCredentials\(/);
  assert.doesNotMatch(inbox, /process\.env\[/);
  assert.match(read("src/features/ai-agents/inbox-draft-actions.ts"), /loadOrgMessagingCredentials\(orgId, channel\)/);
});

test("template create reports errors and normalises the code", () => {
  const inbox = read("src/lib/messaging/inbox-actions.ts");
  assert.match(inbox, /export async function createTemplateAction\(\s*_prev: CreateTemplateFormState,/);
  assert.match(inbox, /toLowerCase\(\)\.replace\(/);
  assert.doesNotMatch(inbox, /console\.error\(\s*"createTemplateAction validation:/);
  assert.match(read("src/components/development/inbox/template-create-form.tsx"), /useActionState/);
});

test("notification rules: due/overdue triggers evaluated, WhatsApp delivered, org stamped", () => {
  assert.equal(milestoneDueMatches("milestone_invoice_due", 0, 2), true);
  assert.equal(milestoneDueMatches("milestone_invoice_due", 0, 5), false);
  assert.equal(milestoneDueMatches("milestone_invoice_due", 0, -1), false);
  assert.equal(milestoneDueMatches("milestone_overdue", 0, -1), true);
  assert.equal(milestoneDueMatches("milestone_overdue", 0, 0), false);
  assert.equal(milestoneDueMatches("milestone_overdue_critical", 0, -29), false);
  assert.equal(milestoneDueMatches("milestone_overdue_critical", 0, -30), true);
  assert.equal(milestoneDueMatches("milestone_overdue_critical", 7, -7), true);

  const job = read("src/lib/development/server/cron/notification-dispatch-job.ts");
  assert.match(job, /MILESTONE_DUE_EVENTS\.has\(r\.triggerEvent\)/);
  assert.match(job, /if \(args\.rule\.channel === "whatsapp"\) \{\s*return dispatchWhatsApp\(/);
  assert.match(job, /getWhatsAppProviderForOrg\(args\.rule\.organizationId\)/);
  assert.match(job, /metadata: \{[\s\S]{0,200}organizationId: args\.rule\.organizationId,/);

  const actions = read("src/lib/development/server/notification-actions.ts");
  assert.doesNotMatch(actions, /export async function dispatchNotification/);
  assert.match(actions, /export async function sendTestNotification[\s\S]{0,200}await requireInternalUser\(\);/);
  assert.match(actions, /async function upsertNotificationRule[\s\S]{0,120}await requireInternalUser\(\);/);
  const ui = read("src/components/development/notifications/notification-rules-tabs.tsx");
  assert.doesNotMatch(ui, /Test send is a Checkpoint 3 polish/);
  assert.match(ui, /Not evaluated/);
});

test("push dry-run is not reported as dispatched; cron card keys off the last run", () => {
  const push = read("src/lib/development/server/notifications/notification-dispatcher.ts");
  assert.doesNotMatch(push, /dispatchStatus: "dispatched",\s*dispatchedAt: new Date\(\),\s*notes: "dry_run/);
  assert.match(push, /not sent: VAPID keys not configured/);
  const trust = read("src/lib/integrations/platform-trust.ts");
  assert.doesNotMatch(trust, /CRON_SECRET set\. Last-run telemetry/);
  assert.match(trust, /No scheduled job has run since/);
  assert.match(read("src/app/(dashboard)/dashboard/settings/integrations/page.tsx"), /lastCronRunAt: await getLastScheduledJobRunAt\(\)/);
});

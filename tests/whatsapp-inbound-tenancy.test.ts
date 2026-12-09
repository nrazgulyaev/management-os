/**
 * WhatsApp inbound (dev-OS) tenancy: a message belongs to the org that owns
 * the RECEIVING number; the sender is matched only inside that org; a
 * message to an unregistered number is marked unroutable instead of being
 * dumped into ARCONIQUE_DEFAULT; site-report drafts are de-duplicated per
 * project per (Bali) day.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const resolver = readFileSync("src/lib/development/whatsapp/phone-resolver.ts", "utf8");
const processor = readFileSync("src/lib/development/whatsapp/inbound-processor.ts", "utf8");

test("sender matching is scoped to the receiving number's org", () => {
  for (const col of [
    "appUsers.organizationId",
    "investors.organizationId",
    "vendors.organizationId",
    "contacts.organizationId",
  ]) {
    assert.ok(resolver.includes(`eq(${col}, organizationId)`), `${col} not scoped`);
  }
  // No org → nothing matched, nothing written.
  assert.match(resolver, /if \(!organizationId\) \{\s*return \{[\s\S]*?entityType: "unknown"[\s\S]*?phoneRegistryId: null/);
});

test("unroutable messages are marked, never defaulted to ARCONIQUE_DEFAULT", () => {
  assert.doesNotMatch(processor, /getOrganizationByCode/);
  assert.match(processor, /if \(!resolvedOrgId\) \{[\s\S]*?markFailed\(messageId, reason\)[\s\S]*?return \{ status: "skipped"/);
  // The guard runs before classification (no AI spend on unroutable messages).
  assert.ok(processor.indexOf("if (!resolvedOrgId)") < processor.indexOf("classifyMessage({"));
});

test("investor Q&A drafts require the investor to be in the routed org", () => {
  assert.match(processor, /eq\(investors\.organizationId, args\.organizationId\)/);
});

test("site-report drafts dedupe per project per Bali day", () => {
  assert.match(processor, /eq\(siteReports\.reportDate, today\)/);
  assert.match(processor, /timeZone: APP_TIME_ZONE/);
});

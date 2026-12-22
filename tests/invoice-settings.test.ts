import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lastFour, missingForSending, validateInvoiceSettings } from "../src/lib/development/invoice-settings-pure";

test("invoice settings: empty is allowed to save, not to send", () => {
  const r = validateInvoiceSettings({});
  assert.ok(r.ok);
  assert.deepEqual(missingForSending(r.ok ? r.value : null), ["legal name", "bank account details"]);
});

test("invoice settings: bank details are all or nothing, SWIFT is normalised", () => {
  assert.equal(validateInvoiceSettings({ bankName: "B" }).ok, false);
  const r = validateInvoiceSettings({ legalName: "PT X", bankName: "B", bankAccountName: "X", bankAccountNumber: "1234-5678", bankSwift: "abcd id ja" });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.value.bankSwift, "ABCDIDJA");
    assert.deepEqual(missingForSending(r.value), []);
  }
  assert.equal(lastFour("1234-5678"), "5678");
  assert.equal(lastFour(""), null);
});

test("no invented issuer or bank details remain in src", () => {
  const banned = [/144-00-0000000/, /01\.234\.567\.8-901\.000/, /361 000 0000/, /Arconique Development Pte/, /billing@arconique\.com/, /Pantai Berawa No\. 88/, /BMRIIDJA/];
  const hits: string[] = [];
  for (const rel of readdirSync("src", { recursive: true }) as string[]) {
    if (!/\.(ts|tsx)$/.test(rel)) continue;
    const text = readFileSync(join("src", rel), "utf8");
    for (const b of banned) if (b.test(text)) hits.push(`${rel}: ${b}`);
  }
  assert.deepEqual(hits, []);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { demoRequestSchema } from "../src/lib/os-site/demo-request-schema";

test("demoRequestSchema accepts a minimal demo request and normalises", () => {
  const r = demoRequestSchema.parse({ fullName: "  Ana Lee ", email: "ANA@Example.com", company: "" });
  assert.equal(r.kind, "demo");
  assert.equal(r.fullName, "Ana Lee");
  assert.equal(r.email, "ana@example.com");
  assert.equal(r.company, undefined);
});

test("demoRequestSchema rejects bad email, short name, unknown product", () => {
  assert.equal(demoRequestSchema.safeParse({ fullName: "Ana", email: "nope" }).success, false);
  assert.equal(demoRequestSchema.safeParse({ fullName: "A", email: "a@b.co" }).success, false);
  assert.equal(
    demoRequestSchema.safeParse({ fullName: "Ana", email: "a@b.co", product: "crm" }).success,
    false,
  );
});

test("demoRequestSchema: a filled honeypot fails validation", () => {
  assert.equal(
    demoRequestSchema.safeParse({ fullName: "Ana", email: "a@b.co", website: "http://spam" }).success,
    false,
  );
});

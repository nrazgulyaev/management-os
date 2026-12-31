import { test } from "node:test";
import assert from "node:assert/strict";
import { kindOf, kindOptions, OWNER_KINDS, typeOfKind } from "../src/features/owners/kinds";
import { HOLDINGS } from "../src/features/owner-taxes/pure";

test("the kinds of company are the ones the tax scheme already keeps", () => {
  assert.deepEqual(Object.keys(OWNER_KINDS).filter((k) => k !== "individual").sort(), Object.keys(HOLDINGS).filter((k) => k !== "personal").sort());
});

test("a PT PMA reads as an Indonesian company, not a foreign one", () => {
  assert.match(OWNER_KINDS.foreign_owned_company, /^PT PMA/);
  assert.match(HOLDINGS.foreign_owned_company, /Indonesian company/);
  assert.equal(typeOfKind("foreign_owned_company"), "company");
});

test("an old company without a kind says so, and only it can stay that way", () => {
  assert.equal(kindOf("company", null), "company");
  assert.equal(kindOf("individual", "foreign_owned_company"), "foreign_owned_company");
  assert.equal(kindOf("family_office", null), "family_office");
  assert.ok(!kindOptions("individual").some((o) => o.value === "company"));
  assert.ok(kindOptions("company").some((o) => o.label === "Company, kind not set yet"));
});

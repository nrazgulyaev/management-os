import { test } from "node:test";
import assert from "node:assert/strict";
import { formBool } from "../src/lib/forms/form-bool-pure";
import { expenseLineSchema } from "../src/features/finance/schema";
import { setStaffActiveSchema, orgPayrollSettingsSchema } from "../src/features/payroll/schema";

test("a select or hidden input posting \"false\" reads as false", () => {
  assert.equal(formBool(true).parse("false"), false);
  assert.equal(formBool(false).parse("true"), true);
  assert.equal(formBool(false).parse("on"), true);
  assert.equal(formBool(false).parse(undefined), false);
  assert.equal(formBool(true).parse(undefined), true);
});

test("\"Capitalised: No\" is stored as not capitalised", () => {
  const parsed = expenseLineSchema.parse({
    expenseType: "repair", description: "x", amountMinor: "100", currency: "USD",
    expenseDate: "2030-01-01", capitalized: "false",
  });
  assert.equal(parsed.capitalized, false);
});

test("a staff member can be deactivated and PPh21 switched off", () => {
  assert.equal(setStaffActiveSchema.parse({ id: "00000000-0000-4000-8000-000000000001", active: "false" }).active, false);
  assert.equal(orgPayrollSettingsSchema.parse({}).pph21Enabled, false);
});

test("an unreadable amount is refused, not posted as zero", () => {
  const base = { expenseType: "repair", description: "x", currency: "USD", expenseDate: "2030-01-01" };
  assert.equal(expenseLineSchema.safeParse({ ...base, amountMinor: "" }).success, false);
  assert.equal(expenseLineSchema.parse({ ...base, amountMinor: "125050" }).amountMinor, 125050n);
});

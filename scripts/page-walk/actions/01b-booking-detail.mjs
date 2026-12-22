import { ORG, done, fill, go, logMark, logSince, main, messages, open, settle, sql } from "./lib.mjs";

const [bk] = await sql`select id, booking_code, check_in::text, check_out::text from bookings where organization_id=${ORG} and booking_code like 'PW-%' and booking_code not like '%-B' and status='confirmed' order by created_at desc limit 1`;
const bid = bk.id;
const show = async (label, page, from) => console.log(`-- ${label}\n   msg=${JSON.stringify((await messages(page)).filter((m) => !m.startsWith("Connected")))}\n   errors=${JSON.stringify(page.errors.splice(0))} log=${logSince(from).slice(0, 500)}`);
const page = await open("admin", `/dashboard/bookings/${bid}`);
const dlg = page.getByRole("dialog");
const tab = async (t) => { await page.locator("main button, main [role=tab]").filter({ hasText: new RegExp("^" + t) }).last().click(); await settle(page); };
const row = async () => (await sql`select status, check_out::text, nights, notes from bookings where id=${bid}`)[0];

await tab("Charges");
let from = logMark();
await page.getByRole("button", { name: "+ Add payment" }).first().click();
await dlg.locator('[name="amount"]').fill("0");
await dlg.getByRole("button", { name: "Record payment" }).click();
await settle(page);
console.log("-- payment 0:", (await dlg.innerText()).replace(/\n/g, " | ").slice(0, 200));
await dlg.locator('[name="amount"]').fill("250.25");
await dlg.getByRole("button", { name: "Record payment" }).dblclick();
await settle(page);
await show("payment (double click)", page, from);
console.log("   db:", await sql`select amount, currency, method, status, organization_id=${ORG} own from booking_payments where booking_id=${bid}`);
await page.reload(); await settle(page); await tab("Charges");
console.log("   after reload:", (await main(page)).split("\n").filter((l) => /250|Paid|Outstanding|CASH|cash/i.test(l)).join(" / ").slice(0, 300));

for (const [button, values, submit] of [["+ Add charge", { description: "Airport pickup", amount: "75" }, /Add charge/]]) {
  from = logMark();
  await page.getByRole("button", { name: button }).first().click();
  await dlg.locator("button").filter({ hasText: submit }).last().click();
  await settle(page);
  console.log("-- empty charge:", (await dlg.innerText()).replace(/\n/g, " | ").slice(0, 200));
  await fill(dlg, values);
  await dlg.locator("button").filter({ hasText: submit }).last().dblclick();
  await settle(page);
  await show(button, page, from);
  console.log("   db:", await sql`select description, amount, currency, organization_id=${ORG} own from booking_charges where booking_id=${bid}`);
}

await tab("Guests");
from = logMark();
await page.getByRole("button", { name: /Add (a )?guest/i }).first().click();
await fill(dlg, { fullName: "PW Party Guest" });
await dlg.locator("button").filter({ hasText: /Add/ }).last().dblclick();
await settle(page);
await show("add party guest", page, from);
console.log("   db:", await sql`select full_name, role, organization_id=${ORG} own from booking_guests where booking_id=${bid}`);

from = logMark();
await page.getByRole("button", { name: "Extend stay" }).first().click();
await dlg.locator('input[type="date"]').fill(bk.check_in);
await dlg.locator("button").filter({ hasText: /Extend|Save/ }).last().click();
await settle(page);
console.log("-- extend to check-in date:", (await dlg.innerText().catch(() => "closed")).replace(/\n/g, " | ").slice(0, 200));
const later = new Date(Date.parse(bk.check_out) + 86400000).toISOString().slice(0, 10);
await dlg.locator('input[type="date"]').fill(later);
await dlg.locator("button").filter({ hasText: /Extend|Save/ }).last().dblclick();
await settle(page);
await show("extend stay", page, from);
console.log("   db:", await row(), "expected", later);

from = logMark();
await go(page, `/dashboard/bookings/${bid}`);
await page.locator("textarea").first().fill("PW note: late arrival");
await page.getByRole("button", { name: /^Save/ }).first().click();
await settle(page);
await page.reload(); await settle(page);
await show("notes", page, from);
console.log("   db:", (await row()).notes, "| visible after reload:", (await main(page)).includes("PW note") || (await page.locator("textarea").first().inputValue()).includes("PW note"));

for (const label of ["Check in", "Check out"]) {
  from = logMark();
  await page.getByRole("button", { name: label, exact: true }).first().dblclick();
  await settle(page); await settle(page);
  await show(label, page, from);
  console.log("   db:", (await row()).status, "| dialogs:", page.dialogs.splice(0));
}
await page.reload(); await settle(page);
console.log("   buttons after check-out:", (await page.locator("main button").allInnerTexts()).join(","));

// cancel another booking
const [other] = await sql`select id from bookings where organization_id=${ORG} and booking_code like 'PW-%-B' and status='confirmed' order by created_at desc limit 1`;
if (other) {
  from = logMark();
  await go(page, `/dashboard/bookings/${other.id}`);
  await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
  await settle(page);
  await show("cancel booking", page, from);
  console.log("   db:", (await sql`select status from bookings where id=${other.id}`)[0].status);
}
await done();

import { ORG, done, fill, go, logMark, logSince, main, messages, open, settle, sql } from "./lib.mjs";

const [villa] = await sql`select v.id, v.unit_code from villas v join projects p on p.id=v.project_id where p.organization_id=${ORG} and v.status<>'archived' order by v.unit_code limit 1`;
const run = Date.now().toString(36).slice(-5).toUpperCase();
const code = `PW-${run}`;
const year = 2030 + (Date.now() % 40);
const d = (m, day) => `${year}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
const show = async (label, page, from) => console.log(`-- ${label}\n   url=${page.url().replace(/^http:\/\/[^/]+/, "")}\n   msg=${JSON.stringify(await messages(page))}\n   errors=${JSON.stringify(page.errors.splice(0))}\n   log=${logSince(from)}`);
const rows = () => sql`select booking_code, status, check_in::text, check_out::text, nights, gross_amount, net_expected_amount, organization_id=${ORG} own, guest_id from bookings where booking_code like ${code + "%"} order by booking_code`;

// create: invalid, then a double click
let from = logMark();
const page = await open("admin", "/dashboard/bookings/new");
const form = page.locator("form").filter({ has: page.locator('[name="bookingCode"]') });
await fill(form, { villaId: villa.id, bookingCode: code, checkIn: d(3, 10), checkOut: d(3, 8), grossAmount: "1000" });
await form.getByRole("button", { name: "Create booking" }).click();
await settle(page);
await show("create with check-out before check-in", page, from);
from = logMark();
await fill(form, { villaId: villa.id, bookingCode: code, checkIn: d(3, 10), checkOut: d(3, 14), grossAmount: "1200.50", cleaningFeeAmount: "100", channelFeeAmount: "50" });
await form.getByRole("button", { name: "Create booking" }).dblclick();
await settle(page); await settle(page);
await show("create (double click)", page, from);
console.log("   db:", await rows());
const detail = page.url();
console.log("   after reload has code:", (await page.reload(), await settle(page), (await main(page)).includes(code)));

// second booking over the same nights
from = logMark();
await go(page, "/dashboard/bookings/new");
await fill(form, { villaId: villa.id, bookingCode: code + "-B", checkIn: d(3, 12), checkOut: d(3, 16), grossAmount: "500" });
await form.getByRole("button", { name: "Create booking" }).click();
await settle(page);
await show("create overlapping", page, from);
// non overlapping second booking, then move it onto the first through Edit
await fill(form, { villaId: villa.id, bookingCode: code + "-B", checkIn: d(3, 20), checkOut: d(3, 22), grossAmount: "500" });
await form.getByRole("button", { name: "Create booking" }).click();
await settle(page);
const second = page.url();
from = logMark();
await go(page, new URL(second).pathname + "/edit");
await fill(form, { villaId: villa.id, checkIn: d(3, 11), checkOut: d(3, 13) });
await form.getByRole("button", { name: "Save changes" }).click();
await settle(page);
await show("edit onto the first booking's nights", page, from);
console.log("   db:", await rows());
from = logMark();
await go(page, new URL(second).pathname + "/edit");
await fill(form, { bookingCode: code, checkIn: d(3, 20), checkOut: d(3, 22) });
await form.getByRole("button", { name: "Save changes" }).click();
await settle(page);
await show("edit to a taken booking code", page, from);
console.log((await main(page)).slice(0, 200));

// calendar block on top of the confirmed booking
from = logMark();
await go(page, "/dashboard/availability/blocks/new");
const bf = page.locator("form").filter({ has: page.locator('[name="startsAt"]') });
await fill(bf, { villaId: villa.id, blockType: "maintenance_block", title: `Block ${run}`, startsAt: `${d(3, 11)}T12:00`, endsAt: `${d(3, 12)}T12:00` });
await bf.locator("button[type=submit]").click();
await settle(page);
await show("block over a booked night", page, from);
console.log("   db:", await sql`select title, block_type, starts_at, status from villa_calendar_blocks where title=${"Block " + run}`);
from = logMark();
await go(page, "/dashboard/availability/blocks/new");
await fill(bf, { villaId: villa.id, blockType: "maintenance_block", title: `Free ${run}`, startsAt: `${d(5, 1)}T12:00`, endsAt: `${d(5, 3)}T12:00` });
await bf.locator("button[type=submit]").dblclick();
await settle(page);
await show("block on free nights (double click)", page, from);
console.log("   db:", await sql`select title, status, organization_id=${ORG} own from villa_calendar_blocks where title=${"Free " + run}`);

// detail page: payment, charge, guest, notes, extend, status
await go(page, new URL(detail).pathname);
from = logMark();
await page.getByRole("button", { name: /^Charges/ }).first().click();
await page.getByRole("button", { name: "+ Add payment" }).first().click();
const dlg = page.getByRole("dialog");
await dlg.locator('[name="amount"]').fill("0");
await dlg.getByRole("button", { name: "Record payment" }).click();
await settle(page);
console.log("-- payment 0:", (await dlg.innerText()).split("\n").slice(0, 4).join(" | "));
await dlg.locator('[name="amount"]').fill("250.25");
await dlg.getByRole("button", { name: "Record payment" }).dblclick();
await settle(page);
await show("payment (double click)", page, from);
const bid = new URL(detail).pathname.split("/").pop();
console.log("   db:", await sql`select amount, currency, method, status, organization_id=${ORG} own from booking_payments where booking_id=${bid}`);
await page.reload(); await settle(page);
console.log("   after reload shows 250.25:", /250\.25/.test(await main(page)));
console.log((await main(page)).slice(0, 2500));
console.log("BOOKING", bid, code);
await done();

// The booking manager creates a booking and moves its dates, both through the forms.
import { ORG, done, fill, go, messages, open, rolePersona, settle, sql } from "./lib.mjs";

const who = await rolePersona("booking_manager");
const [villa] = await sql`select v.id from villas v join projects p on p.id=v.project_id where p.organization_id=${ORG} and v.status<>'archived' order by v.unit_code limit 1`;
const code = `BM-${Date.now().toString(36).slice(-5).toUpperCase()}`;
const year = 2070 + (Date.now() % 25);
const rows = () => sql`select booking_code, check_in::text, check_out::text, organization_id=${ORG} own from bookings where booking_code=${code}`;
const page = await open(who, "/dashboard/bookings/new");
const form = page.locator("form").filter({ has: page.locator('[name="checkIn"]') });
await fill(form, { villaId: villa.id, bookingCode: code, checkIn: `${year}-03-10`, checkOut: `${year}-03-14`, grossAmount: "900" });
await form.getByRole("button", { name: "Create booking" }).click();
await settle(page); await settle(page);
console.log("created:", await rows(), await messages(page));
await go(page, new URL(page.url()).pathname + "/edit");
await fill(form, { checkIn: `${year}-03-11`, checkOut: `${year}-03-15` });
await form.getByRole("button", { name: "Save changes" }).click();
await settle(page); await settle(page);
console.log("moved:", await rows(), await messages(page), page.errors);
await done();

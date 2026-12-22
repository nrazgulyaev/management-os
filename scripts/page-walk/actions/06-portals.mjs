// Guest stay, public hold and owner portal actions.
import { done, fill, fx, go, logMark, logSince, main, messages, open, settle, sql } from "./lib.mjs";
import { autofill } from "./autofill.mjs";

const stay = `/stay/${fx.tokens.stay}`;
const n = async () => (await sql`select (select count(*) from guest_service_requests)::int gsr, (select count(*) from service_requests)::int sr,
  (select count(*) from messages)::int msg, (select count(*) from owner_stay_requests)::int osr, (select count(*) from direct_booking_requests)::int dbr`.catch(async () => [{}]))[0];
const tables = (await sql`select table_name from information_schema.tables where table_schema='public' and (table_name like '%request%' or table_name like '%message%' or table_name like '%thread%')`).map((r) => r.table_name);
const counts = async () => { const o = {}; for (const t of tables) o[t] = (await sql`select count(*)::int n from ${sql(t)}`)[0].n; return o; };
const diff = (a, b) => Object.keys(b).filter((k) => b[k] !== a[k]).map((k) => `${k}+${b[k] - a[k]}`).join(",");

async function form(persona, url, values, label, { pick } = {}) {
  const page = await open(persona, url);
  const f = page.locator("form").filter({ has: page.locator("input:not([type=hidden]), select, textarea") }).last();
  const submit = f.locator("button[type=submit], button:not([type])").last();
  if (!(await f.count())) return console.log(`## ${label}: no form`), page;
  let before = await counts(), from = logMark();
  await submit.click().catch((e) => console.log(e.message.split("\n")[0]));
  await settle(page);
  console.log(`## ${label}\n   empty: wrote=[${diff(before, await counts())}] msg=${JSON.stringify(await messages(page))}`);
  await autofill(f, "portal").catch((e) => console.log("   autofill", e.message.split("\n")[0]));
  if (values) await fill(f, values);
  if (pick) await pick(f);
  before = await counts(); from = logMark();
  await submit.dblclick({ timeout: 4000 }).catch((e) => console.log("   ", e.message.split("\n")[0]));
  await settle(page); await page.waitForTimeout(800);
  console.log(`   filled: wrote=[${diff(before, await counts())}] url=${page.url().split(fx.tokens.stay).pop()} msg=${JSON.stringify(await messages(page))}\n   errors=${JSON.stringify(page.errors.splice(0))} log=${logSince(from).slice(0, 300)}`);
  console.log("   text:", (await main(page)).replace(/\n/g, " / ").match(/.{0,120}(thank|sent|received|submitted|confirm|error|not |couldn|failed).{0,120}/i)?.[0]);
  return page;
}

await form("anon", `${stay}/services`, { category: { index: 1 }.index, title: "PW towels" }, "stay service request");
await form("anon", `${stay}/check-in`, null, "stay check-in");
await form("anon", `/book/hold/${fx.tokens.hold}`, { guestEmail: "pw@example.test", guestCount: 1, termsAccepted: true }, "public hold");
await form("owner", "/owner/inbox/new", { subject: "PW question", body: "PW body" }, "owner message");
await form("owner", "/owner/stays/new", { requestedStart: "2028-03-01", requestedEnd: "2028-03-05", guestsCount: 2, ownerId: 0, villaId: 1 }, "owner stay request");

const c = await open("anon", `${stay}/concierge`);
let before = await counts();
await c.locator("textarea").fill("What are the house rules?");
await c.getByRole("button", { name: "Send" }).dblclick();
await settle(c); await c.waitForTimeout(1500);
console.log("## concierge", diff(before, await counts()), c.errors, (await main(c)).split("\n").slice(-14).join(" / ").slice(0, 500));
await done();

// Invoice settings, then the buyer's own actions on a contract made by f09/f10.
import { done, fill, goto, markLog, newLog, open, press, report, rows, notice, sql, ORG, text, dump, settle, fx } from "./lib.mjs";
const G = process.argv[2];
const short = (d) => d.split("\n").filter((l) => /button|input|select|textarea/.test(l) && !/Sign out|Search villa/.test(l)).map((l) => l.slice(0, 200)).join("\n");
const set = await open("/development-os/settings/invoicing");
const sv = () => rows(sql`select * from organization_invoice_settings where organization_id = ${ORG}`).then((r) => r[0]).catch((e) => e.message);
await fill(set, { billingEmail: "not-an-email" }, "main");
await press(set, "Save invoice details");
report("invoice settings (bad email)", (await set.locator("main input:invalid").count()) > 0 || !JSON.stringify(await sv()).includes("not-an-email"), await notice(set));
await goto(set, "/development-os/settings/invoicing");
const note = "Quote the invoice number " + Date.now().toString(36);
await fill(set, { paymentNote: note }, "main");
await press(set, "Save invoice details", { dbl: true });
const said = (await text(set)).replace(/\s+/g, " ").match(/.{0,40}saved.{0,40}/i)?.[0];
await set.reload(); await settle(set);
report("invoice settings save persists", (await set.locator("textarea[name=paymentNote]").inputValue()) === note, `${said} ${await notice(set)}`);

const [g] = await rows(sql`select * from contract_groups where id = ${G}`);
const [b] = await rows(sql`select b.id, b.contact_id, b.organization_id o from buyers b join app_users u on u.id = ${fx.personas.buyer.appUserId} where b.auth_user_id = u.auth_user_id or b.id in (select buyer_id from buyer_unit_assignments where organization_id = ${ORG}) limit 1`).catch((e) => (console.log(e.message), []));
console.log("buyer", b);
await done();

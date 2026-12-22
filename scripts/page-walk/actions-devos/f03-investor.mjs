// Investor -> commitment -> signature -> capital call -> receipt.
import { done, dump, fill, goto, markLog, newLog, open, press, report, rows, says, notice, sql, ORG, text, fx } from "./lib.mjs";
import { writeFileSync } from "node:fs";
const s = Date.now().toString(36).toUpperCase().slice(-6);
const J = (v) => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? String(x) : x));
const d = "form:has([name=investorCode])", c = "form:has([name=commitmentCode])";
const dlg = notice;
const page = await open("/development-os/investors");

const code = `LPX-${s}`;
const iq = () => rows(sql`select id, legal_name, organization_id from investors where investor_code = ${code}`);
const openAdd = async () => { await goto(page, "/development-os/investors"); await press(page, "Add investor"); };
await openAdd(); markLog();
await fill(page, { investorCode: code, investorType: "lp_private", legalName: `Action LP ${s}`, contactEmail: `lpx-${s.toLowerCase()}@example.test` }, d);
await press(page, "Add investor", { dbl: true, root: d });
let r = await iq();
report("investor add (double click)", r.length === 1 && r[0].organization_id === ORG, `rows=${r.length} ${await dlg(page)} ${newLog()}`);
await openAdd(); markLog();
await fill(page, { investorCode: code, investorType: "lp_private", legalName: "Dup" }, d);
await press(page, "Add investor", { root: d });
report("investor add (duplicate code)", (await iq()).length === 1, `${await dlg(page)} ${newLog().slice(0, 100)}`);
const inv = r[0].id;

const [project] = await rows(sql`insert into projects (organization_id, slug, name, location, status, management_status) values (${ORG}, ${"inv-" + s.toLowerCase()}, ${"Inv Project " + s}, 'Bali', 'planning', 'onboarding') returning id, slug`);
const cc = `CM-${s}`;
const cq = () => rows(sql`select id, committed_amount_usd_minor::text usd, committed_amount_minor::text amt, organization_id, status, profit_share_percent::text pct from capital_commitments where commitment_code = ${cc}`).catch((e) => rows(sql`select * from capital_commitments where commitment_code = ${cc}`));
const openCommit = async () => { await goto(page, `/development-os/investors/${code}`); await press(page, "New commitment"); };
await openCommit(); markLog();
const commitment = { investorId: inv, projectId: project.id, commitmentCode: cc, committedAmountMajor: "150000", profitSharePercent: "12.5", signedAt: "2026-12-01" };
await fill(page, { ...commitment, profitSharePercent: "abc" }, c);
await press(page, "Create commitment", { root: c });
report("commitment add (bad share)", (await cq()).length === 0, `${await dlg(page)} ${newLog().slice(0, 120)}`);
await openCommit();
await fill(page, { ...commitment, profitSharePercent: "150" }, c);
await press(page, "Create commitment", { root: c });
report("commitment add (share 150%)", (await cq()).length === 0, `${await dlg(page)}`);
await sql`update investors set kyc_status = 'approved' where id = ${inv}`;
await openCommit(); markLog();
await fill(page, commitment, c);
await press(page, "Create commitment", { dbl: true, root: c });
r = await cq();
report("investor commitment (double click)", r.length === 1, `rows=${r.length} ${J(r[0])?.slice(0, 250)} ${await dlg(page)} ${newLog()}`);
const commitId = r[0].id;

await goto(page, `/development-os/commitments/${commitId}`);
markLog();
await press(page, "Send for signature", { dbl: true });
const env = await rows(sql`select * from investor_commitment_signatures where commitment_id = ${commitId}`).catch((e) => e.message);
report("commitment send for signature (email off)", env.length === 1, `rows=${env.length} ${(await text(page)).replace(/\s+/g, " ").match(/.{0,80}(email|link|sent).{0,160}/i)?.[0]} ${newLog()}`);

await goto(page, `/development-os/commitments/${commitId}`);
await press(page, "Request capital call");
console.log(await dump(page, "main"));
writeFileSync("/private/tmp/claude-501/s/081154233123/scratchpad/w13d-inv.json", J({ inv, code, commitId, project }));
if (page.errors.length) console.log([...new Set(page.errors)].slice(0, 8));
await done();

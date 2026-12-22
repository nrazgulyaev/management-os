// Plain server-action forms: vendor, commitment, safety incident.
import { done, fill, goto, markLog, newLog, open, press, report, rows, says, sql, ORG } from "./lib.mjs";
const s = Date.now().toString(36).toUpperCase();
const page = await open("/development-os/vendors/new");

async function flow(name, url, values, button, query, check) {
  await goto(page, url);
  markLog();
  await fill(page, values);
  await press(page, button, { dbl: true });
  const r = await rows(query());
  report(`${name} (double click)`, r.length === 1 && (!check || check(r[0])), `rows=${r.length} ${JSON.stringify(r[0], (k, v) => (typeof v === "bigint" ? String(v) : v))?.slice(0, 250)} ${await says(page)} ${newLog()}`);
  return r;
}

const [project] = await rows(sql`select p.id from projects p where organization_id = ${ORG} order by name limit 1`);
await goto(page, "/development-os/finance/commitments/new");
const catId = await page.locator('[name=categoryId] option').nth(1).getAttribute("value");
const po = `PO-${s}`;
const commitment = { projectId: project.id, categoryId: catId, commitmentCode: po, amountMajor: "1234.56", committedDate: "2026-12-20", description: "Concrete works" };
const cq = () => sql`select commitment_code, amount_original_minor::text amt, amount_currency, organization_id, status from dev_commitments_ledger where commitment_code = ${po}`;
await flow("commitment create", "/development-os/finance/commitments/new", commitment, "Create commitment", cq, (r) => r.amt === "123456" && r.organization_id === ORG);
await goto(page, "/development-os/finance/commitments/new");
await fill(page, commitment); await press(page, "Create commitment");
report("commitment create (duplicate code)", (await rows(cq())).length === 1, await says(page));
await goto(page, "/development-os/finance/commitments/new");
await fill(page, { ...commitment, commitmentCode: `${po}-N`, amountMajor: "-5" }); await press(page, "Create commitment");
report("commitment create (negative)", (await rows(sql`select 1 from dev_commitments_ledger where commitment_code = ${po + "-N"}`)).length === 0, await says(page));
await goto(page, "/development-os/finance/commitments/new");
await fill(page, { ...commitment, commitmentCode: `${po}-F`, fxRateAtCommit: "abc" }); await press(page, "Create commitment");
report("commitment create (bad fx)", (await rows(sql`select 1 from dev_commitments_ledger where commitment_code = ${po + "-F"}`)).length === 0, await says(page));

const desc = `Fall from scaffold ${s}`;
const iq = () => sql`select incident_code, organization_id, severity, description from safety_incidents where description = ${desc}`;
await flow("safety incident", "/development-os/safety/new", { projectId: project.id, description: desc }, "Record incident", iq, (r) => r.organization_id === ORG);
if (page.errors.length) console.log([...new Set(page.errors)].slice(0, 8));
await done();

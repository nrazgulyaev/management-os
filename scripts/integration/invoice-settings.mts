// Invoice issuer and bank settings on a THROWAWAY local Postgres (after drizzle/0244_org_invoice_settings.sql):
// role-gated + audited save (last 4 digits only), nothing invented on the PDF, sending refused without
// details, org A's details never on org B's invoices, and the email really carries the PDF.
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, fd, tag } from "./_harness/world.mts";

const resend: Array<Record<string, any>> = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url === "https://api.resend.com/emails") {
    resend.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ id: "re_1" }), { status: 200, headers: { "content-type": "application/json" } });
  }
  throw new Error(`network disabled in test: ${url}`);
}) as typeof fetch;

process.env.EMAIL_DRY_RUN = "0";
process.env.RESEND_API_KEY = "re_test_dummy";
process.env.RESEND_FROM_EMAIL = "noreply@example.test";

// The react-pdf reconciler needs the client build of React (see white-label.mts).
{
  const { default: Module } = await import("node:module");
  const { join } = await import("node:path");
  const M = Module as unknown as { _load: (req: string, parent?: { filename?: string }, main?: boolean) => unknown };
  const load = M._load;
  M._load = function (req, parent, main) {
    if (req === "react" && /@react-pdf/.test(parent?.filename ?? "")) return load.call(this, join(process.cwd(), "node_modules/react/index.js"), parent, main);
    return load.call(this, req, parent, main);
  };
}

const A = await makeOrg("InvA", "developer", ["director"]);
const B = await makeOrg("InvB", "developer", ["finance_manager"]);
const N = await makeOrg("InvN", "developer", ["director"]);
const ACC = await makeOrg("InvAcc", "developer", ["accountant"]);

const { saveInvoiceSettingsAction } = await import("../../src/features/invoice-settings/actions");
const inv = await import("../../src/lib/development/server/invoice-actions");
const { GET } = await import("../../src/app/api/development/invoices/[id]/pdf/route");
const { extractText, getDocumentProxy } = await import("unpdf");
const pdfText = async (bytes: Uint8Array) =>
  (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;

const ACCOUNT_A = "7788 9900 1234 5678";
const ACCOUNT_B = "55544433322";
const detailsA = {
  legalName: "PT Alpha Seller", address: "Alpha Street 1\nDenpasar", taxId: "TAX-ALPHA-77", billingEmail: "billing@alpha.test",
  billingPhone: "+62 800 111", bankName: "Alpha Bank", bankAccountName: "PT Alpha Seller", bankAccountNumber: ACCOUNT_A,
  bankSwift: "alphidja", paymentNote: "Quote the reference.",
};
const detailsB = { legalName: "PT Bravo Seller", bankName: "Bravo Bank", bankAccountName: "PT Bravo Seller", bankAccountNumber: ACCOUNT_B };

// ---- settings: permission, validation, audit ------------------------------------
loginAs(ACC);
const denied = await act(() => saveInvoiceSettingsAction(detailsA));
check("accountant cannot change payment details", /permission/i.test(denied.error ?? ""), denied.error ?? JSON.stringify(denied.result));
loginAs(A);
const partial = await act(() => saveInvoiceSettingsAction({ legalName: "PT Alpha Seller", bankAccountNumber: "12345678" }));
check("half a bank account is refused", partial.result?.ok === false && !!(partial.result as any).fieldErrors?.bankName);
const badSwift = await act(() => saveInvoiceSettingsAction({ ...detailsA, bankSwift: "nope" }));
check("bad SWIFT is refused", badSwift.result?.ok === false);
check("nothing stored after refusals", (await sql`select count(*)::int c from org_invoice_settings where organization_id in (${A.orgId}, ${ACC.orgId})`)[0].c === 0);

const saved = await act(() => saveInvoiceSettingsAction({ ...detailsA, organizationId: B.orgId } as never));
check("director saves", saved.result?.ok === true, JSON.stringify(saved));
check("client-supplied org ignored", (await sql`select count(*)::int c from org_invoice_settings where organization_id = ${B.orgId}`)[0].c === 0);
await act(() => saveInvoiceSettingsAction({ ...detailsA, bankAccountNumber: "1111 2222 9999" }));
await act(() => saveInvoiceSettingsAction(detailsA));
const audits = await sql`select * from audit_events where organization_id = ${A.orgId} and action = 'invoice_settings.updated' order by created_at`;
const last = audits.at(-1)!;
check("every save audited with the actor", audits.length === 3 && audits.every((a) => a.actor_user_id === A.userId));
check("audit keeps last 4 old and new", last.metadata.accountLast4 === "5678" && last.metadata.previousAccountLast4 === "9999" && last.metadata.changedFields.includes("bankAccountNumber"), JSON.stringify(last.metadata));
const auditDump = JSON.stringify(audits);
check("audit never holds a full account number", !auditDump.includes(ACCOUNT_A) && !auditDump.replace(/ /g, "").includes("7788990012345678") && !auditDump.includes("1111 2222"));
loginAs(B);
check("finance manager saves", (await act(() => saveInvoiceSettingsAction(detailsB))).result?.ok === true);

// ---- invoices --------------------------------------------------------------------
const issue = async (w: typeof A, code: string) => {
  const ids = await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [c] = await tx`insert into contacts (full_name, email) values (${"Buyer " + code}, ${`buyer-${code}-${tag}@example.test`}) returning id`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${w.orgId}, ${`ip-${code}-${tag}`}, ${"Project " + code}, 'Canggu') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${p.id}, ${`iv-${code}-${tag}`}, ${"V-" + code}, gen_random_uuid()) returning id`;
    const [g] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type, total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date)
      values (${w.orgId}, ${c.id}, ${v.id}, ${p.id}, gen_random_uuid(), 'off_plan_three_part', 10000000, 160000000000, 16000, 10000000, '2026-01-01') returning id`;
    const [m] = await tx`insert into contract_milestones (organization_id, contract_group_id, sequence, name, trigger_type, collection_percent, expected_amount_usd_minor, expected_amount_idr_minor, fx_rate_expected)
      values (${w.orgId}, ${g.id}, 1, 'Foundation', 'date', 10, 1000000, 16000000000, 16000) returning id`;
    return { milestoneId: m.id as string };
  });
  loginAs(w);
  const r = await act(() => inv.issueInvoiceForMilestone(fd({ milestoneId: ids.milestoneId })));
  if (!r.result?.ok) throw new Error(r.error ?? "issue failed");
  return r.result.invoiceId;
};
const iA = await issue(A, "A");
const iB = await issue(B, "B");
const iN = await issue(N, "N");
const download = async (w: typeof A, id: string) => {
  loginAs(w);
  const res = await GET(new Request("http://x.test") as never, { params: Promise.resolve({ id }) });
  return { status: res.status, text: res.status === 200 ? await pdfText(new Uint8Array(await res.arrayBuffer())) : "" };
};
const invented = /Arconique Development|144-00|01\.234\.567|361 000|billing@arconique|Pantai Berawa|BMRIIDJA|Mandiri/;

const dN = await download(N, iN);
check("draft without details downloads and says so", dN.status === 200 && dN.text.includes("PAYMENT DETAILS NOT SET"));
check("…and invents nothing", !invented.test(dN.text) && !/ARCONIQUE|Tax ID/.test(dN.text.replace(/(?<=\b\w) (?=\w\b)/g, "")) && dN.text.includes("InvN"));
const dA = await download(A, iA);
check("A's draft carries A's details", ["PT Alpha Seller", "Alpha Street 1", "Denpasar", "TAX-ALPHA-77", "billing@alpha.test", "Alpha Bank", ACCOUNT_A, "ALPHIDJA", "Quote the reference."].every((s) => dA.text.includes(s)) && !dA.text.includes("PAYMENT DETAILS NOT SET"), dA.text.slice(0, 600));
const dB = await download(B, iB);
check("B's draft carries B's, never A's", dB.text.includes(ACCOUNT_B) && !/Alpha/i.test(dB.text) && !dB.text.includes("5678") && !invented.test(dB.text));
check("missing optional values are omitted", !dB.text.includes("Tax ID") && !dB.text.includes("SWIFT"));
check("another org cannot download A's invoice", (await download(B, iA)).status === 404);
check("garbage id is 404", (await download(A, "nope")).status === 404 && (await download(A, randomUUID())).status === 404);

// ---- send ------------------------------------------------------------------------
const send = async (w: typeof A, id: string) => {
  loginAs(w);
  resend.length = 0;
  return (await act(() => inv.sendInvoice(fd({ invoiceId: id })))).result!;
};
const logs = async (id: string) => sql`select body, status from dev_notification_delivery_log where trigger_entity_id = ${id}`;

const rN = await send(N, iN);
check("send refused without details, with a link to settings", rN.ok === false && /legal name and bank account details/.test(rN.error ?? "") && rN.settingsHref === "/development-os/settings/invoicing", JSON.stringify(rN));
check("…nothing sent, logged or marked sent", resend.length === 0 && (await logs(iN)).length === 0 && (await sql`select status from invoices where id = ${iN}`)[0].status === "draft");
await act(() => saveInvoiceSettingsAction({ legalName: "PT November" }));
const rN2 = await send(N, iN);
check("legal name alone is not enough", rN2.ok === false && /bank account details/.test(rN2.error ?? "") && !/legal name/.test(rN2.error ?? "") && resend.length === 0);

check("org B cannot send A's invoice", (await send(B, iA)).ok === false && resend.length === 0);

const rA = await send(A, iA);
check("A sends", rA.ok === true && resend.length === 1, JSON.stringify(rA));
const payload = resend[0];
const att = payload?.attachments?.[0];
check("Resend payload has one PDF attachment", payload?.attachments?.length === 1 && att.content_type === "application/pdf" && /^invoice-.*\.pdf$/.test(att.filename));
const bytes = Buffer.from(att?.content ?? "", "base64");
check("attachment is a PDF", bytes.subarray(0, 4).toString() === "%PDF");
const sentText = await pdfText(bytes);
check("attached PDF carries A's account, not B's, and reads Sent", sentText.includes(ACCOUNT_A) && !sentText.includes(ACCOUNT_B) && !/Draft/.test(sentText));
check("subject and sender name the seller, reply goes to billing", payload.subject.endsWith("— PT Alpha Seller") && String(payload.from).startsWith("PT Alpha Seller <") && payload.reply_to === "billing@alpha.test", `${payload.subject} | ${payload.from}`);
const logA = await logs(iA);
check("log has file name and size, not the bytes", logA.length === 1 && logA[0].body.includes(`[Attachment: ${att.filename}, ${bytes.length} bytes]`) && !logA[0].body.includes(att.content.slice(0, 40)) && logA[0].body.length < 600, logA[0]?.body);
const rowA = (await sql`select status, issued_at, sent_at from invoices where id = ${iA}`)[0];
check("invoice marked sent with its issue date", rowA.status === "sent" && !!rowA.issued_at && !!rowA.sent_at);

process.env.EMAIL_DRY_RUN = "1";
const rB = await send(B, iB);
const logB = await logs(iB);
check("dry run: no provider call, attachment still recorded", rB.ok === true && resend.length === 0 && /\[Attachment: invoice-.*\.pdf, \d+ bytes\]/.test(logB[0]?.body ?? ""), logB[0]?.body);
check("dry run does not mark it sent", (await sql`select status from invoices where id = ${iB}`)[0].status === "draft");

loginAs(A);
await act(() => inv.voidInvoice(fd({ invoiceId: iA, reason: "test" })));
process.env.EMAIL_DRY_RUN = "0";
check("a void invoice cannot be sent", (await send(A, iA)).ok === false && resend.length === 0);

done();

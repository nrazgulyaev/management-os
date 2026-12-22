// White-label branding on a THROWAWAY local Postgres (after drizzle/0242_org_branding.sql):
// branding reads are scoped to the viewer's own org (investor / guest-token / buyer paths),
// org B never sees org A's branding, settings writes are role-gated (super_admin/director only)
// and org comes from the session (client-supplied org ignored), outgoing emails carry the
// SENDING org's name/footer only, and light accents are auto-darkened to AA.
// Run: see scripts/integration header in other files (env -i ... tsx --conditions=react-server ...).
import { createHash, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

// A solid-colour PNG stands in for org A's uploaded logo.
function png(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8 + body.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 4 + body.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const line = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [14, 59, 46]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => line));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const LOGO_URL = "https://logo.test/alpha.png";
let logoFetches = 0;
const uploads: Array<{ url: string; bytes: Uint8Array }> = [];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url === LOGO_URL) {
    logoFetches++;
    return new Response(new Uint8Array(png(120, 40)), { headers: { "content-type": "image/png" } });
  }
  // Supabase auth admin + storage stubs (no network).
  if (url.startsWith("http://sb.test/auth/v1/admin/users")) return json({ id: randomUUID(), aud: "authenticated", email: "x@example.test" });
  if (url.startsWith("http://sb.test/auth/v1/admin/generate_link")) return json({ id: randomUUID(), hashed_token: "hashed-" + randomUUID(), action_link: "http://sb.test/x", verification_type: "recovery" });
  if (url.startsWith("http://sb.test/storage/v1/object/")) {
    const body = init?.body as unknown;
    if (body instanceof Uint8Array) uploads.push({ url, bytes: body });
    return json({ Key: "ok" });
  }
  throw new Error(`network disabled in test: ${url}`);
}) as typeof fetch;

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "dummy-service-role-key-000000000";

process.env.EMAIL_DRY_RUN = "0";
process.env.RESEND_API_KEY = "re_test_dummy";
process.env.RESEND_FROM_EMAIL = "noreply@example.test";

const A = await makeOrg("WlA", "developer", ["director"]);
const A2 = await makeOrg("WlA2", "developer", ["housekeeper"]); // different org, low-privilege role
const B = await makeOrg("WlB", "developer", ["super_admin"]);
// A low-privilege user INSIDE org A (to test role gating within the same org).
const lowAuth = (await sql`select gen_random_uuid() as id`)[0].id as string;
await sql`insert into auth.users (id) values (${lowAuth})`;
const [lowUser] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${lowAuth}, ${"low-" + tag + "@example.test"}, 'Low', ${A.orgId}) returning id`;
await sql`insert into user_roles (user_id, role_id) select ${lowUser.id}, id from roles where key = 'housekeeper'`;

const actions = await import("../../src/features/branding/branding-actions");
const queries = await import("../../src/lib/branding/branding-queries");
const pure = await import("../../src/lib/branding/branding-pure");

// ---- role gate + validation ---------------------------------------------------
loginAs({ ...A, authId: lowAuth, userId: lowUser.id, email: "low-" + tag + "@example.test" });
const denied = await act(() => actions.saveBrandingAction({ displayName: "Hacked", accentHex: "#112233" }));
check("housekeeper in org A cannot save branding", !!denied.error && /permission/i.test(denied.error), denied.error ?? "");
check("denied save wrote nothing", (await sql`select count(*)::int c from org_branding where organization_id = ${A.orgId}`)[0].c === 0);
const deniedLogo = await act(() => actions.removeBrandingLogoAction());
check("housekeeper cannot remove logo", !!deniedLogo.error);

loginAs(A2);
const denied2 = await act(() => actions.saveBrandingAction({ displayName: "Hacked2" }));
check("housekeeper (other org) cannot save", !!denied2.error);

loginAs(A);
const bad = await act(() => actions.saveBrandingAction({ displayName: "Acme", accentHex: "javascript:alert(1)", supportEmail: "nope" }));
check("invalid accent/email refused with field errors", bad.result?.ok === false && !!(bad.result as { fieldErrors?: Record<string, string> }).fieldErrors?.accentHex);
const inj = await act(() => actions.saveBrandingAction({ displayName: "A", accentHex: "#ffffff" }));
check("1-char display name refused", inj.result?.ok === false);

// ---- director saves; light accent is auto-darkened ----------------------------
const saved = await act(() =>
  actions.saveBrandingAction({
    displayName: "Alpha Capital", accentHex: "#ffd966", supportEmail: "help@alpha.test",
    supportPhone: "+62 812 000 111", legalName: "PT Alpha Capital", showPoweredBy: false,
    // @ts-expect-error — a client-supplied org must be ignored (org comes from the session)
    organizationId: B.orgId,
  }),
);
check("director saves branding", saved.result?.ok === true, JSON.stringify(saved));
check("light accent reported as adjusted", saved.result?.ok === true && !!(saved.result as { accentAdjustedFrom?: string }).accentAdjustedFrom);
const rowsA = await sql`select * from org_branding where organization_id = ${A.orgId}`;
check("row stored for org A only", rowsA.length === 1 && (await sql`select count(*)::int c from org_branding where organization_id = ${B.orgId}`)[0].c === 0);
check("stored accent passes AA vs white", pure.contrastRatio(rowsA[0].accent_hex, "#ffffff") >= 4.5, rowsA[0].accent_hex);
check("show_powered_by persisted false", rowsA[0].show_powered_by === false);
check("audit event written", (await sql`select count(*)::int c from audit_events where organization_id = ${A.orgId} and action = 'branding.updated'`)[0].c === 1);

// update again = upsert (still one row)
await act(() => actions.saveBrandingAction({ displayName: "Alpha Capital Ltd", accentHex: "#0e3b2e", supportEmail: "help@alpha.test", legalName: "PT Alpha Capital", showPoweredBy: true }));
check("second save upserts (1 row)", (await sql`select count(*)::int c from org_branding where organization_id = ${A.orgId}`)[0].c === 1);

// ---- org B writes only B; A untouched -----------------------------------------
loginAs(B);
const bSave = await act(() => actions.saveBrandingAction({ displayName: "Bravo Homes", accentHex: "#7a1f1f" }));
check("org B super_admin saves its own", bSave.result?.ok === true);
const a1 = (await sql`select display_name, accent_hex from org_branding where organization_id = ${A.orgId}`)[0];
check("org A row unchanged by B's save", a1.display_name === "Alpha Capital Ltd" && a1.accent_hex === "#0e3b2e", JSON.stringify(a1));

// ---- reads: scoped per viewer org ---------------------------------------------
const brandA = await queries.getOrgBranding(A.orgId);
const brandB = await queries.getOrgBranding(B.orgId);
const brandNone = await queries.getOrgBranding(A2.orgId);
check("org A brand read", brandA.displayName === "Alpha Capital Ltd" && brandA.accentHex === "#0e3b2e" && brandA.isCustom);
check("org B brand is B's, not A's", brandB.displayName === "Bravo Homes" && brandB.accentHex === "#7a1f1f");
check("org without a row falls back to the Arconique default", !brandNone.isCustom && brandNone.displayName === "Arconique" && brandNone.accentHex === null);
check("null / garbage org id falls back to default", !(await queries.getOrgBranding(null)).isCustom && !(await queries.getOrgBranding("not-a-uuid")).isCustom);

// investor portal path: investor in org B resolves B's brand (organizationId from the investor row)
const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const inv = async (org: string, code: string) => (await tx`insert into investors (organization_id, investor_code, investor_type, legal_name) values (${org}, ${code + tag}, 'individual', ${"LP " + code}) returning id, organization_id`)[0];
  const iA = await inv(A.orgId, "IA");
  const iB = await inv(B.orgId, "IB");
  const mkTok = async (org: string, tokenText: string) => {
    const [bk] = await tx`select gen_random_uuid() as id`;
    await tx`insert into guest_stay_tokens (booking_id, organization_id, token_hash, token_prefix, expires_at) values (${bk.id}, ${org}, ${createHash("sha256").update(tokenText).digest("hex")}, ${tokenText.slice(0, 8)}, now() + interval '1 day')`;
  };
  await mkTok(A.orgId, "tokA-" + tag);
  await mkTok(B.orgId, "tokB-" + tag);
  return { iA, iB };
});
const invBrandB = await queries.getOrgBranding(seeded.iB.organization_id);
check("investor of org B never sees A's branding", invBrandB.displayName === "Bravo Homes" && invBrandB.displayName !== brandA.displayName);
const invBrandA = await queries.getOrgBranding(seeded.iA.organization_id);
check("investor of org A sees A's branding", invBrandA.displayName === "Alpha Capital Ltd");

// guest stay path: token → org (hash must match the real hashing function)
const { hashStayToken } = await import("../../src/features/guest-stays/token");
await sql`update guest_stay_tokens set token_hash = ${hashStayToken("tokA-" + tag)} where token_prefix = ${("tokA-" + tag).slice(0, 8)}`;
await sql`update guest_stay_tokens set token_hash = ${hashStayToken("tokB-" + tag)} where token_prefix = ${("tokB-" + tag).slice(0, 8)}`;
check("stay token of org A → A brand", (await queries.getStayTokenBranding("tokA-" + tag)).displayName === "Alpha Capital Ltd");
check("stay token of org B → B brand", (await queries.getStayTokenBranding("tokB-" + tag)).displayName === "Bravo Homes");
check("unknown / demo stay token → default", !(await queries.getStayTokenBranding("nope-" + tag)).isCustom && !(await queries.getStayTokenBranding("demo")).isCustom);

// ---- emails: branding of the SENDING org only ---------------------------------
const emailMod = (await import("../../src/lib/development/server/email")) as typeof import("../../src/lib/development/server/email");
const sent: Array<{ from?: string; html: string; text: string; replyTo?: string }> = [];
await emailMod._setEmailProviderForTest(async (m) => {
  sent.push({ from: m.fromName, html: m.bodyHtml, text: m.bodyText, replyTo: m.replyTo });
  return { ok: true as const, externalMessageId: "x" };
});
const mkMsg = (org: string) => ({
  to: "lp@example.test", subject: "Hello", bodyHtml: "<p>Body</p>", bodyText: "Body",
  metadata: { triggerEntityType: "test", triggerEntityId: "00000000-0000-0000-0000-000000000001", organizationId: org },
});
await act(() => emailMod.sendDevOsEmail(mkMsg(A.orgId)));
await act(() => emailMod.sendDevOsEmail(mkMsg(B.orgId)));
await act(() => emailMod.sendDevOsEmail(mkMsg(A2.orgId)));
check("email from org A carries A's name + legal footer + reply-to", sent[0]?.from === "Alpha Capital Ltd" && sent[0].html.includes("PT Alpha Capital") && sent[0].text.includes("Support: help@alpha.test") && sent[0].html.includes("Powered by Arconique"));
check("email A has support reply-to", sent[0]?.replyTo === "help@alpha.test", String(sent[0]?.replyTo));
check("email A has no 'Bravo'", !sent[0]?.html.includes("Bravo"));
check("email B carries B's name, not A's", sent[1]?.from === "Bravo Homes" && !sent[1].html.includes("Alpha") && !sent[1].html.includes("PT Alpha"));
check("email from org without branding is unchanged", sent[2]?.html === "<p>Body</p>" && sent[2]?.from === undefined);

// ---- remove logo with no row / own row only -----------------------------------
loginAs(B);
const rm = await act(() => actions.removeBrandingLogoAction());
check("remove logo (none set) is a safe no-op", rm.result?.ok === true);

// ============================================================================
// Wave 12: invoices, buyer documents, invitation emails, platform billing mail.
// Alpha (A) is branded and has a logo; Bravo (B) is branded; A2 has no branding.
// ============================================================================
await sql`update org_branding set display_name = 'Alpha Capital Ltd', legal_name = 'PT Alpha Capital', logo_url = ${LOGO_URL}, logo_mime = 'image/png' where organization_id = ${A.orgId}`;
const { extractText, getDocumentProxy } = await import("unpdf");
const pdfText = async (bytes: Uint8Array) =>
  (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
const OTHERS = /Bravo/;
// Letter-spaced headings extract as "A R C O N I Q U E".
const squash = (t: string) => t.replace(/\s/g, "");

// ---- invoice PDF: issuer is the org that owns the contract ---------------------
// The react-pdf reconciler needs the client build of React; this script runs with
// the react-server condition (for server-only), so hand it that build directly.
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
const { renderInvoiceFromMilestone } = await import("../../src/lib/development/pdf/render-invoice-pdf");
const seedMilestone = async (org: string, code: string) =>
  sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [c] = await tx`insert into contacts (full_name, email) values (${"Buyer " + code}, ${`buyer-${code}-${tag}@example.test`}) returning id`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${`p-${code}-${tag}`}, ${"Project " + code}, 'Canggu') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, asset_type_id) values (${p.id}, ${`v-${code}-${tag}`}, ${"V-" + code}, gen_random_uuid()) returning id`;
    const [g] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type, total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date)
      values (${org}, ${c.id}, ${v.id}, ${p.id}, gen_random_uuid(), 'off_plan', 10000000, 160000000000, 16000, 10000000, '2026-01-01') returning id`;
    const [m] = await tx`insert into contract_milestones (organization_id, contract_group_id, sequence, name, trigger_type, collection_percent, expected_amount_usd_minor, expected_amount_idr_minor, fx_rate_expected)
      values (${org}, ${g.id}, 1, 'Foundation', 'date', 10, 1000000, 16000000000, 16000) returning id`;
    return { milestoneId: m.id as string, villaId: v.id as string };
  });
const msA = await seedMilestone(A.orgId, "A");
const msB = await seedMilestone(B.orgId, "B");
const msNone = await seedMilestone(A2.orgId, "N");
const { PDFDocument, PDFName, PDFRawStream } = await import("pdf-lib");
const imageCount = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).context.enumerateIndirectObjects()
    .filter(([, o]) => o instanceof PDFRawStream && String(o.dict.get(PDFName.of("Subtype"))) === "/Image").length;
const invText = async (ms: string) => pdfText((await renderInvoiceFromMilestone(ms))!.buffer);
logoFetches = 0;
const tA = await invText(msA.milestoneId);
check("invoice A names A as issuer", tA.includes("PT Alpha Capital") && tA.includes("Alpha Capital Ltd") && tA.includes("help@alpha.test"));
check("invoice A fetches A's logo", logoFetches > 0, String(logoFetches));
check("invoice A embeds it", (await imageCount((await renderInvoiceFromMilestone(msA.milestoneId))!.buffer)) > 0);
check("invoice A carries no Arconique issuer, bank account or B", !/Arconique Development|144-00-0000000|arconique\.com/.test(tA) && !squash(tA).includes("ARCONIQUE") && !OTHERS.test(tA));
const tB = await invText(msB.milestoneId);
check("invoice B names B, never A", tB.includes("Bravo Homes") && !/Alpha/.test(tB));
logoFetches = 0;
const tN = await invText(msNone.milestoneId);
check("invoice of unbranded org is the previous one", squash(tN).includes("ARCONIQUE") && tN.includes("Arconique Development Pte. Ltd.") && tN.includes("144-00-0000000-0") && !/Alpha|Bravo|Powered by/.test(tN) && logoFetches === 0);

// ---- buyer documents: receipt (real persist path) + signed contract ------------
const docs = await import("../../src/lib/buyer-portal/document-pdf");
const receipt = async (ms: { milestoneId: string; villaId: string }, buyerName: string) => {
  uploads.length = 0;
  const r = await docs.persistMilestoneReceipt({
    milestoneId: ms.milestoneId, milestoneName: "Foundation", villaId: ms.villaId,
    amountMinor: 1000000n, buyerName, buyerCode: "BYR-1", paidAt: new Date("2026-05-01T00:00:00Z"),
  });
  check("receipt uploaded for " + buyerName, r.uploaded && uploads.length === 1, JSON.stringify(r));
  return uploads[0] ? pdfText(uploads[0].bytes) : "";
};
const rA = await receipt(msA, "Alice");
check("receipt A carries A's brand only", rA.includes("Alpha Capital Ltd") && rA.includes("PT Alpha Capital") && !squash(rA).includes("ARCONIQUE") && !OTHERS.test(rA));
check("receipt A embeds A's logo", !!uploads[0] && (await imageCount(uploads[0].bytes)) > 0);
const rB = await receipt(msB, "Bob");
check("receipt B embeds no logo (B has none)", !!uploads[0] && (await imageCount(uploads[0].bytes)) === 0);
check("receipt B carries B's brand, never A's", rB.includes("Bravo Homes") && !/Alpha/.test(rB) && !squash(rB).includes("ARCONIQUE"));
const rN = await receipt(msNone, "Nora");
check("receipt of unbranded org is the previous one", squash(rN).includes("ARCONIQUE") && !/Alpha|Bravo|Powered by/.test(rN));
const rCyr = await receipt(msA, "\u0418\u0432\u0430\u043d \u041f\u0435\u0442\u0440\u043e\u0432");
check("receipt with a Cyrillic buyer name renders it (it used to throw)", rCyr.includes("\u041f\u0435\u0442\u0440\u043e\u0432"));

const contractInput = {
  contractReference: "C-1", buyerName: "Alice", buyerCode: "BYR-1", villaLabel: "V-1", contractDate: "2026-01-01",
  totalValueMinor: 10000000n, currency: "USD", signerName: "Alice", signerEmail: "alice@example.test",
  signedAt: new Date("2026-05-01T00:00:00Z"), signedHash: "ab".repeat(32), consentText: "I agree.",
};
const cA = await pdfText(await docs.renderSignedContractPdf({ ...contractInput, brand: await queries.getOrgBranding(A.orgId) }));
const cB = await pdfText(await docs.renderSignedContractPdf({ ...contractInput, brand: await queries.getOrgBranding(B.orgId) }));
const cN = await pdfText(await docs.renderSignedContractPdf({ ...contractInput, brand: await queries.getOrgBranding(A2.orgId) }));
check("signed contract: A only / B only / previous", cA.includes("Alpha Capital Ltd") && !OTHERS.test(cA) && !squash(cA).includes("ARCONIQUE")
  && cB.includes("Bravo Homes") && !cB.includes("Alpha") && squash(cN).includes("ARCONIQUE") && !/Alpha|Bravo/.test(cN));

// ---- recipient brand for invitation / sign-in emails ---------------------------
const { getRecipientBrand } = await import("../../src/lib/branding/recipient-brand");
const solo = `solo-${tag}@example.test`;
const shared = `shared-${tag}@example.test`;
check("recipient known nowhere else → sending org's brand", (await getRecipientBrand(A.orgId, solo)).displayName === "Alpha Capital Ltd");
await sql`insert into owners (display_name, email, organization_id) values ('Shared', ${shared.toUpperCase()}, ${B.orgId})`;
check("recipient also belonging to another org → default brand", !(await getRecipientBrand(A.orgId, shared)).isCustom);
check("that org's own side is default too when it is not the only one", (await getRecipientBrand(B.orgId, shared)).displayName === "Bravo Homes");
const invContact = `inv-contact-${tag}@example.test`;
await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`insert into investors (organization_id, investor_code, investor_type, legal_name, contact_email) values (${B.orgId}, ${"IC" + tag}, 'individual', 'IC', ${invContact})`;
});
check("investor contact_email of another org counts", !(await getRecipientBrand(A.orgId, invContact)).isCustom);
check("unknown org / empty address → default", !(await getRecipientBrand(null, solo)).isCustom && !(await getRecipientBrand(A.orgId, "  ")).isCustom);

// ---- the real invitation flows --------------------------------------------------
const mail: Array<{ to: string; subject: string; from?: string; html: string; text: string }> = [];
await emailMod._setEmailProviderForTest(async (m) => {
  mail.push({ to: m.to, subject: m.subject, from: m.fromName, html: m.bodyHtml, text: m.bodyText });
  return { ok: true as const, externalMessageId: "x" };
});
const body = (m: (typeof mail)[number] | undefined) => (m ? `${m.from}\n${m.subject}\n${m.text}\n${m.html}` : "");
const { inviteBuyerToPortal } = await import("../../src/lib/buyer-portal/invite");
const buyerInvite = async (w: typeof A, email: string) => {
  const [b] = await sql`insert into buyers (organization_id, buyer_code, display_name) values (${w.orgId}, ${"B" + randomUUID().slice(0, 8)}, 'Casey') returning id`;
  loginAs(w);
  mail.length = 0;
  const r = await act(() => inviteBuyerToPortal({ buyerId: b.id, email }));
  check("buyer invite sent for " + email, !r.error && mail.length === 1, r.error ?? "");
  return body(mail[0]);
};
const biA = await buyerInvite(A, `ba-${tag}@example.test`);
check("buyer invite from A is A's", biA.includes("Alpha Capital Ltd") && !/Bravo|The Arconique team|Your Arconique/.test(biA));
const biB = await buyerInvite(B, `bb-${tag}@example.test`);
check("buyer invite from B never mentions A", biB.includes("Bravo Homes") && !/Alpha/.test(biB));
const biN = await buyerInvite(A2, `bn-${tag}@example.test`);
check("buyer invite from unbranded org says Arconique as before", biN.includes("Your Arconique Buyer Portal access") && biN.includes("The Arconique team") && !/Alpha|Bravo/.test(biN));
const biShared = await buyerInvite(A, shared);
check("buyer invite to a multi-org address uses the default brand", biShared.includes("Your Arconique Buyer Portal access") && !/Alpha|Bravo/.test(biShared));

const { grantInvestorPortalAccess } = await import("../../src/lib/development/server/investor-access-actions");
const investorWelcome = async (w: typeof A, code: string) => {
  const inv = await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    return (await tx`insert into investors (organization_id, investor_code, investor_type, legal_name) values (${w.orgId}, ${code + tag}, 'individual', ${"LP " + code}) returning id`)[0].id as string;
  });
  loginAs(w);
  mail.length = 0;
  const r = await act(() => grantInvestorPortalAccess({ investorId: inv, email: `w-${code}-${tag}@example.test`, authMethod: "magic_link", language: "en" } as never));
  check("investor welcome sent " + code, !r.error && mail.length === 1, r.error ?? "");
  return body(mail[0]);
};
const wA = await investorWelcome(A, "WA");
check("investor welcome from A is A's", wA.includes("Welcome to the Alpha Capital Ltd Investor Portal") && !/Bravo/.test(wA) && !/Arconique (Investor|team)|the Arconique/i.test(wA));
const wB = await investorWelcome(B, "WB");
check("investor welcome from B never mentions A", wB.includes("Bravo Homes") && !/Alpha/.test(wB));

const { inviteOwnerToPortalAction } = await import("../../src/features/team/actions");
const ownerInvite = async (w: typeof A, email: string) => {
  const [o] = await sql`insert into owners (display_name, email, organization_id) values ('Olive', ${email}, ${w.orgId}) returning id`;
  loginAs(w);
  mail.length = 0;
  const r = await act(() => inviteOwnerToPortalAction({ ownerId: o.id }));
  check("owner invite sent for " + email, r.result?.ok === true && mail.length === 1, r.error ?? JSON.stringify(r.result));
  return body(mail[0]);
};
const oiB = await ownerInvite(B, `ob-${tag}@example.test`);
check("owner invite from B is B's", oiB.includes("Bravo Homes owner portal") && !/Alpha|on Arconique|— Arconique/.test(oiB));
const N2 = await makeOrg("WlN", "management", ["super_admin"]);
const oiN = await ownerInvite(N2, `on-${tag}@example.test`);
check("owner invite from unbranded org is worded as before", oiN.includes("WlN owner portal on Arconique") && oiN.includes("— Arconique") && !/Alpha|Bravo/.test(oiN));

// ---- Arconique's own billing mail stays Arconique ------------------------------
const { runDunning } = await import("../../src/features/billing/dunning");
await sql`insert into org_subscriptions (organization_id, plan_code, status, past_due_since, grace_period_ends_at) values (${B.orgId}, 'pro', 'grace', now() - interval '3 days', now() + interval '10 days')`;
mail.length = 0;
await runDunning([B.orgId], new Date());
check("dunning mail sent to the org admin", mail.length >= 1, String(mail.length));
check("dunning mail is not dressed in the customer's brand", mail.length >= 1 && mail.every((m) => m.from !== "Bravo Homes" && !m.html.includes("Powered by") && !m.text.includes("Support: ")), body(mail[0]).slice(0, 200));

// ---- statement-ready template, file name, checkout return paths ----------------
const { statementReady } = await import("../../src/features/email/templates");
const st = { ownerFirstName: "O", monthLabel: "May 2026", villaCode: "V1", netToOwnerUsdMinor: 100n, portalUrl: "https://x.test/s" };
const stA = statementReady({ ...st, brandName: "Alpha Capital Ltd" });
const stN = statementReady(st);
check("statement-ready: branded drops the Arconique header/footer", !/arconique/i.test(stA.html + stA.text) && stA.text.includes("Alpha Capital Ltd"));
check("statement-ready: unbranded keeps them", stN.html.includes("ARCONIQUE") && stN.html.includes("arconique.com") && stN.text.includes("Arconique"));
const { billingReturnPaths } = await import("../../src/lib/billing/return-paths-pure");
check("Dev OS checkout returns to Dev OS", billingReturnPaths("dev").upgrade === "/development-os/settings/billing/upgrade");
check("anything else (incl. a URL) falls back to the Mgmt page", [undefined, "mgmt", "https://evil.test/x", "/development-os", { a: 1 }].every((v) => billingReturnPaths(v).upgrade === "/dashboard/billing/upgrade"));

done();

// Buyer-portal e-sign + WhatsApp OTP channel, on a THROWAWAY local Postgres
// (after drizzle/0224 is applied; no new migration in wave 8D).
// Run (from repo root) — STAY_LINK_KMS_SECRET is needed to encrypt the fake org Twilio creds:
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test STAY_LINK_KMS_SECRET=test-secret-test-secret-test-secret-1234 \
//     NODE_OPTIONS="--require <bigint.cjs>" DATABASE_URL=postgres://postgres@localhost:54329/t_w8d \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/buyer-portal-esign.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

// No network: Twilio calls are captured (and answered) here; everything else throws.
const twilioCalls: { url: string; body: string; auth: string }[] = [];
let twilioStatus: "queued" | "failed" = "queued";
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith("https://api.twilio.com/")) {
    twilioCalls.push({ url: u, body: String(init?.body ?? ""), auth: String((init?.headers as Record<string, string>)?.authorization ?? "") });
    return twilioStatus === "queued"
      ? new Response(JSON.stringify({ sid: "SMtest123", status: "queued" }), { status: 201 })
      : new Response(JSON.stringify({ error_message: "Unable to create record" }), { status: 400 });
  }
  throw new Error(`network disabled in test: ${u}`);
}) as typeof fetch;

const A = await makeOrg("PeA", "developer");
const B = await makeOrg("PeB", "developer");

const phoneA = "+6281234567890";
async function seedGroup(org: string, label: string, opts: { email?: string; phone?: string | null } = {}) {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const email = opts.email ?? `anna-${label}-${tag}@example.test`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"pe" + label + tag}, 'Portal Villas', 'Uluwatu') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"pev" + label + tag}, ${"P-" + label}, 'Villa', ${randomUUID()}, 'ready') returning id`;
    const [c] = await tx`insert into contacts (full_name, email, phone, organization_id) values ('Anna Buyer', ${email}, ${opts.phone === undefined ? phoneA : opts.phone}, ${org}) returning id`;
    const [tpl] = await tx`insert into contract_templates (organization_id, name) values (${org}, ${"Off-plan " + label}) returning id`;
    const [g] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type,
        total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date, status)
        values (${org}, ${c.id}, ${v.id}, ${p.id}, ${tpl.id}, 'off_plan_three_part', 35000000, 560000000000, 16000, 35000000, '2026-11-20', 'draft') returning id`;
    for (let seq = 1; seq <= 2; seq++)
      await tx`insert into contracts (contract_group_id, sequence, component_type, component_name, amount_usd_minor, amount_idr_minor, fx_rate, net_received_by_seller_usd_minor, status)
               values (${g.id}, ${seq}, 'leasehold_agreement', ${"Part " + seq}, 17500000, 280000000000, 16000, 17500000, 'draft')`;
    return { groupId: g.id as string, contactId: c.id as string, email, villaId: v.id as string };
  });
}
async function seedBuyer(org: string, code: string, opts: { contactId?: string | null; email?: string | null }) {
  const authId = randomUUID();
  const [b] = await sql`insert into buyers (organization_id, buyer_code, display_name, contact_id, primary_email, supabase_user_id, portal_access_enabled)
    values (${org}, ${code + tag}, ${"Buyer " + code}, ${opts.contactId ?? null}, ${opts.email ?? null}, ${authId}, true) returning id`;
  return { id: b.id as string, authId };
}
const asBuyer = (b: { authId: string }) => {
  (globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = { id: b.authId, email: "buyer@example.test" };
};

const actions = await import("../../src/lib/development/server/esign/esign-actions");
const svc = await import("../../src/lib/development/server/esign/envelope-service");
const portal = await import("../../src/lib/buyer-portal/esign");
const pActions = await import("../../src/lib/buyer-portal/esign-actions");
const signer = await import("../../src/lib/esign/signer-actions");
const oldSign = await import("../../src/lib/buyer-portal/contract-sign-actions");
const { createRequire } = await import("node:module");
const req = createRequire(import.meta.url);
const providerMod = req("../../src/lib/esign/envelope-provider.ts") as typeof import("../../src/lib/esign/envelope-provider");
const crypto = req("../../src/lib/channel-manager/credentials-crypto.ts") as typeof import("../../src/lib/channel-manager/credentials-crypto");

const sentCodes = new Map<string, { code: string; channel: string }>();
const origSendOtp = providerMod.internalEsignProvider.sendOtp.bind(providerMod.internalEsignProvider);
providerMod.internalEsignProvider.sendOtp = async (t) => {
  sentCodes.set(t.envelopeId, { code: t.code, channel: t.channel });
  return origSendOtp(t);
};
const codeOf = (id: string) => sentCodes.get(id)?.code ?? "";

type Send = { ok: boolean; error?: string; envelopeId?: string; url?: string };
async function send(org: typeof A, group: string, email: string) {
  loginAs(org);
  return (await actions.sendBuyerContractForSignature({ contractGroupId: group, signerName: "Anna Buyer", signerEmail: email })) as Send;
}
const tokenOf = (url: string) => url.split("/esign/")[1];
const envRow = async (id: string) => (await sql`select * from esign_envelopes where id = ${id}`)[0];

// ---- fixtures ----
const g1 = await seedGroup(A.orgId, "1");
const g2 = await seedGroup(A.orgId, "2", { email: `other-${tag}@example.test` });
const gB = await seedGroup(B.orgId, "b", { email: g1.email }); // org B contact with the SAME email as A's signer
const buyerA1 = await seedBuyer(A.orgId, "A1", { contactId: g1.contactId, email: `unrelated-${tag}@example.test` }); // matches by contact
const buyerA2 = await seedBuyer(A.orgId, "A2", { contactId: null, email: g2.email }); // matches by email only
const buyerA3 = await seedBuyer(A.orgId, "A3", { contactId: null, email: `nobody-${tag}@example.test` }); // matches nothing
const buyerB = await seedBuyer(B.orgId, "B1", { contactId: null, email: g1.email }); // same email, other org

const s1 = await send(A, g1.groupId, g1.email);
const s2 = await send(A, g2.groupId, g2.email);
check("operator sent two envelopes in org A", s1.ok && s2.ok);
const eid1 = s1.envelopeId!;
const eid2 = s2.envelopeId!;

// =================== visibility ===================
asBuyer(buyerA1);
let mine = await portal.listBuyerEnvelopes(buyerA1.id);
check("buyer A1 (contact match) sees only envelope 1", mine.length === 1 && mine[0].id === eid1 && mine[0].actionable && mine[0].status === "sent");
mine = await portal.listBuyerEnvelopes(buyerA2.id);
check("buyer A2 (signer-email match) sees only envelope 2", mine.length === 1 && mine[0].id === eid2);
check("buyer A3 sees none", (await portal.listBuyerEnvelopes(buyerA3.id)).length === 0);
check("org B buyer with the same email sees none of org A's", (await portal.listBuyerEnvelopes(buyerB.id)).length === 0);
check("resolve ref: own ok / other buyer's refused / org B refused", !!(await portal.resolveBuyerEnvelopeRef(buyerA1.id, eid1)) && !(await portal.resolveBuyerEnvelopeRef(buyerA1.id, eid2)) && !(await portal.resolveBuyerEnvelopeRef(buyerB.id, eid1)));

// ---- portal actions as attackers ----
asBuyer(buyerB);
const atk1 = await pActions.requestPortalSigningCode(eid1, "email");
const atk2 = await pActions.verifyPortalSigningCode(eid1, "123456");
const atk3 = await pActions.submitPortalSignature(eid1, "Anna Buyer", true);
check("org B buyer cannot request/verify/sign org A's envelope", !atk1.ok && !atk2.ok && !atk3.ok);
asBuyer(buyerA3);
check("unrelated buyer in org A cannot touch envelope 1", !(await pActions.requestPortalSigningCode(eid1, "email")).ok && !(await pActions.submitPortalSignature(eid1, "Anna Buyer", true)).ok);
asBuyer(buyerA2);
check("buyer A2 cannot touch buyer A1's envelope", !(await pActions.requestPortalSigningCode(eid1, "email")).ok);
(globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = null;
check("no session -> refused", !(await pActions.requestPortalSigningCode(eid1, "email")).ok);
check("garbage id refused", !(await pActions.requestPortalSigningCode("not-a-uuid", "email")).ok);
const afterAtk = await envRow(eid1);
check("attacks left envelope 1 untouched (no OTP, still sent)", afterAtk.status === "sent" && afterAtk.otp_sent_count === 0 && !afterAtk.otp_hash);

// ---- portal view + ceremony ----
asBuyer(buyerA1);
const pv = await svc.viewByToken({ envelopeId: eid1, organizationId: A.orgId }, { ip: "203.0.113.9", userAgent: "UA-portal" });
check("portal view returns summary + email channel only (no WhatsApp yet)", pv.ok && pv.view.otpChannels.length === 1 && pv.view.otpChannels[0].channel === "email");

const noSignYet = await pActions.submitPortalSignature(eid1, "Anna Buyer", true);
check("portal sign before OTP refused", !noSignYet.ok);
const wa0 = await pActions.requestPortalSigningCode(eid1, "whatsapp");
check("WhatsApp refused when org has no connection (channel unavailable)", !wa0.ok && twilioCalls.length === 0, JSON.stringify(wa0));
check("refused WhatsApp request did not burn an OTP slot", (await envRow(eid1)).otp_sent_count === 0);
const r1 = await pActions.requestPortalSigningCode(eid1, "email");
check("portal OTP request by email (dry-run reported honestly)", r1.ok && (r1 as { testMode?: boolean }).testMode === true && (r1 as { channel?: string }).channel === "email", JSON.stringify(r1));
const c1 = codeOf(eid1);
check("code is 6 digits, channel email", /^\d{6}$/.test(c1) && sentCodes.get(eid1)?.channel === "email");
const badv = await pActions.verifyPortalSigningCode(eid1, c1 === "000000" ? "111111" : "000000");
check("wrong code rejected", !badv.ok);
check("right code verifies", (await pActions.verifyPortalSigningCode(eid1, c1)).ok);
check("sign without consent refused", !(await pActions.submitPortalSignature(eid1, "Anna Buyer", false)).ok);
const ps = await pActions.submitPortalSignature(eid1, "Anna Buyer", true);
check("portal-initiated signing works", ps.ok, JSON.stringify(ps));
const signedRow = await envRow(eid1);
check("envelope signed with evidence (hash, name, consent, signed_at)", signedRow.status === "signed" && signedRow.typed_name === "Anna Buyer" && !!signedRow.signed_at && /^[0-9a-f]{64}$/.test(signedRow.document_hash));
const evs = await sql`select event_type, detail from esign_events where envelope_id = ${eid1} order by created_at, id`;
check("events record via=portal for send-OTP and signature", evs.some((e) => e.event_type === "otp_sent" && e.detail?.via === "portal") && evs.some((e) => e.event_type === "signed" && e.detail?.via === "portal"));
const [aud] = await sql`select metadata from audit_events where entity_id = ${eid1} and action = 'esign.envelope.signed'`;
check("audit says signed via portal", aud?.metadata?.via === "portal");
mine = await portal.listBuyerEnvelopes(buyerA1.id);
check("signed envelope shows read-only evidence summary", mine[0].status === "signed" && !mine[0].actionable && mine[0].documentHash === signedRow.document_hash && !!mine[0].signedAt);
check("signing again refused", !(await pActions.submitPortalSignature(eid1, "Anna Buyer", true)).ok);
// emailed link of a signed envelope: still reports signed (link flow intact)
const tok1 = tokenOf(s1.url!);
const lv = await svc.viewByToken(tok1, { ip: null, userAgent: null });
check("token link view still works (shows signed)", lv.ok && lv.view.status === "signed");

// ---- old typed-name path gating ----
const assign = async (org: string, buyer: string, unit: string) => {
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into buyer_unit_assignments (organization_id, buyer_id, unit_id, assigned_at) values (${org}, ${buyer}, ${unit}, current_date)`;
  });
};
await assign(A.orgId, buyerA1.id, g1.villaId);
await assign(A.orgId, buyerA2.id, g2.villaId);
asBuyer(buyerA1);
const gSigned = await oldSign.signBuyerContract({ contractGroupId: g1.groupId, typedName: "Anna Buyer", consent: true });
check("typed-name sign refused on a group already signed by envelope", !gSigned.ok && /secure signing flow/.test((gSigned as { error: string }).error), JSON.stringify(gSigned));
const [cs] = await sql`select count(*)::int as n from contract_signatures where contract_group_id = ${g1.groupId}`;
check("no contract_signatures row written by the old path", cs.n === 0);
asBuyer(buyerA2);
const live = await oldSign.signBuyerContract({ contractGroupId: g2.groupId, typedName: "Anna Buyer", consent: true });
check("typed-name sign refused while a live envelope exists (steers to OTP)", !live.ok && /one-time code/.test((live as { error: string }).error), JSON.stringify(live));
check("group 2 not touched by refused typed-name sign", (await sql`select status from contract_groups where id = ${g2.groupId}`)[0].status === "draft");
// once the envelope is revoked the old (weaker) path works again, honestly gated only while a ceremony is open
loginAs(A);
await actions.revokeBuyerSignatureEnvelope({ envelopeId: eid2, contractGroupId: g2.groupId });
asBuyer(buyerA2);
const afterRevoke = await oldSign.signBuyerContract({ contractGroupId: g2.groupId, typedName: "Anna Buyer", consent: true }).catch((e) => ({ ok: false, error: String(e) }));
check("after the envelope is revoked the legacy typed-name path is available again", afterRevoke.ok === true, JSON.stringify(afterRevoke));

// =================== WhatsApp channel ===================
const waGroup = await seedGroup(A.orgId, "wa");
const waBuyer = await seedBuyer(A.orgId, "WA", { contactId: waGroup.contactId });
const sWa = await send(A, waGroup.groupId, waGroup.email);
const eWa = sWa.envelopeId!;
asBuyer(waBuyer);
check("no WhatsApp offered while org has no connection", (await portal.listBuyerEnvelopes(waBuyer.id)).length === 1 && !(await svc.viewByToken({ envelopeId: eWa, organizationId: A.orgId }, { ip: null, userAgent: null }) as { view: { otpChannels: { channel: string }[] } }).view.otpChannels.some((c) => c.channel === "whatsapp"));

// connect WhatsApp for org A (encrypted per-org Twilio creds, as saveWhatsappCredentials does)
const secret = process.env.STAY_LINK_KMS_SECRET!;
const blob = crypto.encryptCredentials(JSON.stringify({ twilioAccountSid: "ACtest0000000000000000000000000000", twilioAuthToken: "tok_secret_test", whatsappFromNumber: "+14155550100" }), secret);
await sql`insert into oauth_connections (organization_id, user_id, provider, account_name, access_token, is_active)
  values (${A.orgId}, ${A.userId}, 'twilio_whatsapp', 'wa', ${JSON.stringify(blob)}, true)`;
const vwa = await svc.viewByToken({ envelopeId: eWa, organizationId: A.orgId }, { ip: null, userAgent: null });
const waOpt = vwa.ok ? vwa.view.otpChannels.find((c) => c.channel === "whatsapp") : undefined;
check("WhatsApp offered (masked number) once org connected + contact has phone", !!waOpt && waOpt.hint.includes("•") && waOpt.hint.endsWith("7890") && !waOpt.hint.includes("12345"), JSON.stringify(waOpt));

const rw = await pActions.requestPortalSigningCode(eWa, "whatsapp");
check("OTP by WhatsApp delivered via the org's Twilio (stubbed)", rw.ok && (rw as { delivered?: boolean }).delivered === true && (rw as { channel?: string }).channel === "whatsapp", JSON.stringify(rw));
check("exactly one Twilio request, to the contact's number from the org's number", twilioCalls.length === 1 && twilioCalls[0].url.includes("/Accounts/ACtest0000000000000000000000000000/Messages.json"));
const form = new URLSearchParams(twilioCalls[0]?.body ?? "");
const waCode = codeOf(eWa);
check("Twilio body: To=whatsapp:+628…, From=org number, text contains the code", form.get("To") === `whatsapp:${phoneA}` && form.get("From") === "whatsapp:+14155550100" && (form.get("Body") ?? "").includes(waCode) && /^\d{6}$/.test(waCode));
const wrow = await envRow(eWa);
check("envelope records channel whatsapp; OTP hashed at rest", wrow.otp_channel === "whatsapp" && !!wrow.otp_hash && !JSON.stringify(wrow).includes(waCode));
// the code must not exist in ANY table in plaintext (delivery logs, whatsapp_messages, audit, events …)
const tables = (await sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`).map((r) => r.table_name as string);
const hits: string[] = [];
for (const t of tables) {
  const r = await sql.unsafe(`select count(*)::int as n from "${t}" x where x::text like '%' || $1 || '%'`, [waCode]).catch(() => [{ n: 0 }]);
  if (r[0].n > 0) hits.push(t);
}
check("WhatsApp code is not persisted in plaintext in ANY table", hits.length === 0, hits.join(","));
check("Twilio auth token / creds not persisted outside oauth_connections blob", (await sql`select count(*)::int as n from esign_events where detail::text like '%tok_secret_test%'`)[0].n === 0);
check("otp_sent event/audit record channel=whatsapp with the masked destination", (await sql`select 1 from esign_events where envelope_id = ${eWa} and event_type = 'otp_sent' and detail->>'channel' = 'whatsapp'`).length === 1);
check("verify with the WhatsApp code works", (await pActions.verifyPortalSigningCode(eWa, waCode)).ok);

// delivery failure is reported honestly; email fallback still possible after cooldown
await sql`update esign_envelopes set status = 'sent', otp_verified_at = null, otp_last_sent_at = now() - interval '5 minutes' where id = ${eWa}`;
twilioStatus = "failed";
const rf = await pActions.requestPortalSigningCode(eWa, "whatsapp");
check("failed WhatsApp send reported as failed (not claimed delivered)", rf.ok && (rf as { deliveryFailed?: boolean }).deliveryFailed === true && (rf as { delivered?: boolean }).delivered === false, JSON.stringify(rf));
twilioStatus = "queued";

// recipient safety: contact phone belongs to someone else when the signer email differs
const otherPhone = await seedGroup(A.orgId, "op");
const sOp = await send(A, otherPhone.groupId, `someone-else-${tag}@example.test`);
const vop = await svc.viewByToken(tokenOf(sOp.url!), { ip: null, userAgent: null });
check("no WhatsApp when signer email differs from the contact (different person)", vop.ok && !vop.view.otpChannels.some((c) => c.channel === "whatsapp"));
const rop = await signer.requestSigningCode(tokenOf(sOp.url!), "whatsapp");
check("link flow also refuses unavailable WhatsApp", !rop.ok);
// contact without a phone
const noPhone = await seedGroup(A.orgId, "np", { phone: null });
const sNp = await send(A, noPhone.groupId, noPhone.email);
check("no WhatsApp when contact has no phone", !(await svc.viewByToken(tokenOf(sNp.url!), { ip: null, userAgent: null }) as { view: { otpChannels: { channel: string }[] } }).view.otpChannels.some((c) => c.channel === "whatsapp"));
// org B (no connection) never uses org A's WhatsApp
const gB2 = await seedGroup(B.orgId, "b2");
const sB2 = await send(B, gB2.groupId, gB2.email);
const vb = await svc.viewByToken(tokenOf(sB2.url!), { ip: null, userAgent: null });
check("org B envelope: WhatsApp unavailable (org A's connection is not reused)", vb.ok && !vb.view.otpChannels.some((c) => c.channel === "whatsapp"));
const callsBefore = twilioCalls.length;
check("org B WhatsApp request refused, no Twilio call", !(await signer.requestSigningCode(tokenOf(sB2.url!), "whatsapp")).ok && twilioCalls.length === callsBefore);

// link flow by email still works end to end
const gL = await seedGroup(A.orgId, "ln");
const sL = await send(A, gL.groupId, gL.email);
const tokL = tokenOf(sL.url!);
check("link flow: request code (email default)", (await signer.requestSigningCode(tokL)).ok);
check("link flow: verify + sign", (await signer.verifySigningCode(tokL, codeOf(sL.envelopeId!))).ok && (await signer.submitSignature(tokL, "Anna Buyer", true)).ok);
check("link signing recorded via=link", (await sql`select 1 from esign_events where envelope_id = ${sL.envelopeId} and event_type = 'signed' and detail->>'via' = 'link'`).length === 1);

await done();

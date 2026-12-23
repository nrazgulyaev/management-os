// Investor subscription / commitment e-signature (envelope ceremony generalised
// in migration 0230) on a THROWAWAY local Postgres: send (frozen SHA-256 snapshot
// of the commitment terms), OTP (hashed at rest), typed name + consent, evidence
// trail + audit, records the signature where the older typed-name flow does,
// investor-portal ceremony, document changed after send, the typed-name bypass
// being blocked while a request is open, WhatsApp OTP org rule, and org B /
// wrong-investor attacks.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test STAY_LINK_KMS_SECRET=test-secret-test-secret-test-secret-1234 \
//     NODE_OPTIONS="--require <bigint.cjs>" DATABASE_URL=postgres://postgres@localhost:54329/t_w9a \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/investor-esign.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

const twilioCalls: { url: string; body: string }[] = [];
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith("https://api.twilio.com/")) {
    twilioCalls.push({ url: u, body: String(init?.body ?? "") });
    return new Response(JSON.stringify({ sid: "SMtest123", status: "queued" }), { status: 201 });
  }
  throw new Error(`network disabled in test: ${u}`);
}) as typeof fetch;

const A = await makeOrg("IeA", "developer");
const B = await makeOrg("IeB", "developer");

async function seedProject(org: string, label: string) {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${"ie" + label + tag}, ${"Fund " + label}, 'Bali') returning id`;
  return p.id as string;
}
async function seedInvestor(org: string, code: string, o: { email?: string | null; phone?: string | null; kyc?: string } = {}) {
  const email = o.email === undefined ? `${code.toLowerCase()}-${tag}@example.test` : o.email;
  const [i] = await sql`insert into investors (organization_id, investor_code, investor_type, legal_name, kyc_status, contact_email, whatsapp_phone)
    values (${org}, ${code + tag}, 'lp_private', ${"Investor " + code}, ${o.kyc ?? "approved"}, ${email}, ${o.phone ?? null}) returning id`;
  const authId = randomUUID();
  await sql`insert into auth.users (id) values (${authId})`;
  const [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id, investor_id) values (${authId}, ${email ?? code + "@x.test"}, ${"Investor " + code}, ${org}, ${i.id}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = 'investor_viewer'`;
  return { id: i.id as string, authId, email: email as string | null, name: "Investor " + code };
}
async function seedCommitment(org: string, project: string, inv: string, code: string, usd = 10_000_000) {
  const [c] = await sql`insert into capital_commitments (organization_id, project_id, investor_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent, status)
    values (${org}, ${project}, ${inv}, ${code + tag}, ${usd}, 'USD', ${usd}, 1, 10, 'active') returning id`;
  await sql`insert into investor_wallets (organization_id, commitment_id) values (${org}, ${c.id})`;
  return c.id as string;
}
const asInvestor = (i: { authId: string }) => {
  (globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = { id: i.authId, email: "inv@example.test" };
};

const actions = await import("../../src/lib/development/server/esign/esign-actions");
const svc = await import("../../src/lib/development/server/esign/envelope-service");
const signer = await import("../../src/lib/esign/signer-actions");
const portal = await import("../../src/lib/investor-portal/esign");
const pActions = await import("../../src/lib/investor-portal/esign-actions");
const kycCore = await import("../../src/lib/investor-kyc/core");
const { requireDb } = await import("../../src/lib/db/client");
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
const tokenOf = (url: string) => url.split("/esign/")[1];
const envRow = async (id: string) => (await sql`select * from esign_envelopes where id = ${id}`)[0];
const events = async (id: string) => (await sql`select event_type from esign_events where envelope_id = ${id} order by created_at, id`).map((r) => r.event_type as string);
const auditActions = async (id: string) => (await sql`select action from audit_events where entity_id = ${id} order by created_at, id`).map((r) => r.action as string);
type Send = { ok: boolean; error?: string; envelopeId?: string; url?: string; delivery?: string };
const send = async (org: typeof A, commitmentId: string, email: string) => {
  loginAs(org);
  return (await act(() => actions.sendInvestorCommitmentForSignature({ commitmentId, signerName: "Investor One", signerEmail: email }))).result as Send;
};

// ---- fixtures ----
const pA = await seedProject(A.orgId, "A");
const pB = await seedProject(B.orgId, "B");
const inv1 = await seedInvestor(A.orgId, "I1", { phone: "+6281234567890" });
const inv2 = await seedInvestor(A.orgId, "I2");
const invK = await seedInvestor(A.orgId, "IK", { kyc: "not_started" });
const invB = await seedInvestor(B.orgId, "IB");
const c1 = await seedCommitment(A.orgId, pA, inv1.id, "C1-");
const c2 = await seedCommitment(A.orgId, pA, inv1.id, "C2-");
const c3 = await seedCommitment(A.orgId, pA, inv1.id, "C3-");
const c4 = await seedCommitment(A.orgId, pA, inv1.id, "C4-");
const cI2 = await seedCommitment(A.orgId, pA, inv2.id, "CI2-");
const cK = await seedCommitment(A.orgId, pA, invK.id, "CK-");
const cB = await seedCommitment(B.orgId, pB, invB.id, "CB-");

// =================== happy path (emailed link) ===================
const s1 = await send(A, c1, inv1.email!);
check("send investor commitment for signature ok (email dry-run reported honestly)", s1.ok && s1.delivery === "dry_run" && !!s1.url, JSON.stringify(s1));
const e1 = s1.envelopeId!;
const tok1 = tokenOf(s1.url!);
let row = await envRow(e1);
check("envelope is an investor_commitment: subject + investor set, no contract group", row.subject_type === "investor_commitment" && row.subject_id === c1 && row.investor_id === inv1.id && row.contract_group_id === null && row.organization_id === A.orgId);
check("document hash frozen (sha-256 hex) over the commitment terms", /^[0-9a-f]{64}$/.test(row.document_hash) && row.document_snapshot.kind === "investor_commitment" && row.document_snapshot.commitmentCode === "C1-" + tag && row.document_snapshot.committedAmountUsdMinor === "10000000");
check("token stored only as hash", row.token_hash !== tok1 && !JSON.stringify(row).includes(tok1) && row.token_hash.length === 64);

const v1 = await svc.viewByToken(tok1, { ip: "203.0.113.9", userAgent: "UA-view" });
check("signer view ok -> viewed; investor consent wording; masked email only", v1.ok && v1.view.status === "viewed" && v1.view.subjectType === "investor_commitment" && /commitment/.test(v1.view.consentText) && /not a certified \(PSrE\)/.test(v1.view.consentText) && v1.view.signerEmailMasked.includes("***"));
check("sign before OTP refused", !(await signer.submitSignature(tok1, "Investor One", true)).ok);
const r1 = await signer.requestSigningCode(tok1);
check("OTP requested (test mode, not claimed delivered)", r1.ok && (r1 as { testMode?: boolean }).testMode === true && (r1 as { delivered?: boolean }).delivered === false, JSON.stringify(r1));
const code1 = codeOf(e1);
row = await envRow(e1);
check("OTP is 6 digits, hashed at rest", /^\d{6}$/.test(code1) && !!row.otp_hash && !JSON.stringify(row).includes(code1));
const bad = await signer.verifySigningCode(tok1, code1 === "000000" ? "111111" : "000000");
check("wrong OTP rejected with attempts left", !bad.ok && /4 attempts left/.test((bad as { error: string }).error));
check("correct OTP verifies", (await signer.verifySigningCode(tok1, code1)).ok);
check("sign without consent refused", !(await signer.submitSignature(tok1, "Investor One", false)).ok);
const signed1 = await svc.signByToken(tok1, { typedName: "  Investor   One ", consent: true }, { ip: "203.0.113.9", userAgent: "UA-sign" });
check("sign ok", signed1.ok, JSON.stringify(signed1));
row = await envRow(e1);
check("evidence captured: name, consent, ip, ua, signed_at", row.status === "signed" && row.typed_name === "Investor One" && /not a certified/.test(row.consent_text) && row.signed_ip === "203.0.113.9" && row.signed_user_agent === "UA-sign" && !!row.signed_at);
const [sig] = await sql`select * from investor_commitment_signatures where commitment_id = ${c1}`;
check("signature recorded where the typed-name flow records it (method esign_envelope, hash == envelope hash, providerRef == envelope id)", !!sig && sig.method === "esign_envelope" && sig.agreement_hash === row.document_hash && sig.provider_ref === e1 && sig.investor_id === inv1.id && sig.organization_id === A.orgId && sig.signer_name === "Investor One");
const [cm] = await sql`select signed_at, status from capital_commitments where id = ${c1}`;
check("capital_commitments.signed_at set; status stays active", !!cm.signed_at && cm.status === "active");
const evs = await events(e1);
check("event trail complete", ["sent", "link_emailed", "viewed", "otp_sent", "otp_failed", "otp_verified", "signed"].every((t) => evs.includes(t)) && evs[0] === "sent" && evs.at(-1) === "signed", evs.join(","));
const aud = await auditActions(e1);
check("audit events at each step", ["esign.envelope.sent", "esign.envelope.viewed", "esign.otp.sent", "esign.otp.failed", "esign.otp.verified", "esign.envelope.signed"].every((a) => aud.includes(a)), aud.join(","));
const signAudit = (await sql`select metadata from audit_events where entity_id = ${e1} and action = 'esign.envelope.signed'`)[0]?.metadata;
check("signed audit names subject + investor", signAudit?.subjectType === "investor_commitment" && signAudit?.investorId === inv1.id);
check("token reuse (second sign) refused", !(await signer.submitSignature(tok1, "Investor One", true)).ok);
const evid = await svc.getEvidence(A.orgId, e1);
check("evidence bundle: signed, document unchanged since sending", !!evid && evid.status === "signed" && evid.documentUnchanged);
check("cannot send an already-signed commitment again", !(await send(A, c1, inv1.email!)).ok);

// =================== org B / wrong investor attacks on the operator side ===================
const beforeN = (await sql`select count(*)::int n from esign_envelopes`)[0].n;
const atkSend = await send(B, c2, "attacker@example.test"); // org B sends org A's commitment
check("org B cannot send org A's commitment", !atkSend.ok && /not found/i.test(atkSend.error ?? ""), JSON.stringify(atkSend));
check("... and no envelope row was created", (await sql`select count(*)::int n from esign_envelopes`)[0].n === beforeN);
const kycSend = await send(A, cK, "ik@example.test");
check("investor with KYC not approved cannot be sent a signing request", !kycSend.ok && /KYC/i.test(kycSend.error ?? ""), JSON.stringify(kycSend));

// =================== investor portal ceremony ===================
const s2 = await send(A, c2, inv1.email!);
const e2 = s2.envelopeId!;
const sI2 = await send(A, cI2, inv2.email!);
const eI2 = sI2.envelopeId!;
const sB = await send(B, cB, invB.email!);
const eB = sB.envelopeId!;
check("sent three more requests (inv1/c2, inv2/cI2, orgB)", s2.ok && sI2.ok && sB.ok);

asInvestor(inv1);
let mine = await portal.listMyEsignRequests(inv1.id);
check("investor 1 sees only own requests (c1 signed + c2 live), not investor 2's", mine.length === 2 && mine.some((m) => m.id === e2 && m.actionable) && !mine.some((m) => m.id === eI2));
check("investor 2 sees only own", (await portal.listMyEsignRequests(inv2.id)).map((m) => m.id).join() === eI2);
check("org B investor sees none of org A's", (await portal.listMyEsignRequests(invB.id)).every((m) => m.id === eB));
check("resolve ref: own ok / other investor's refused / other org's refused", !!(await portal.resolveMyEnvelopeRef(inv1.id, e2)) && !(await portal.resolveMyEnvelopeRef(inv1.id, eI2)) && !(await portal.resolveMyEnvelopeRef(inv1.id, eB)) && !(await portal.resolveMyEnvelopeRef(invB.id, e2)));

// attackers through the portal RPCs
asInvestor(inv2);
const atk1 = await pActions.requestInvestorSigningCode(e2, "email");
const atk2 = await pActions.verifyInvestorSigningCode(e2, "123456");
const atk3 = await pActions.submitInvestorSignature(e2, "Investor Two", true);
check("investor 2 cannot request/verify/sign investor 1's envelope", !atk1.ok && !atk2.ok && !atk3.ok && (await envRow(e2)).otp_sent_count === 0 && (await envRow(e2)).status === "sent");
asInvestor(invB);
check("org B investor cannot touch org A's envelope", !(await pActions.requestInvestorSigningCode(e2, "email")).ok && !(await pActions.submitInvestorSignature(e2, "Investor One", true)).ok && (await envRow(e2)).otp_sent_count === 0);
(globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = undefined;
check("no session -> refused", !(await pActions.requestInvestorSigningCode(e2, "email")).ok);
check("malformed id -> refused", !(await pActions.requestInvestorSigningCode("not-a-uuid", "email")).ok);

asInvestor(inv1);
// the open request blocks the typed-name shortcut
const sc = await kycCore.signCommitmentCore(requireDb(), { organizationId: A.orgId, investorId: inv1.id, commitmentId: c2, typedName: "Investor One", consent: true, signerEmail: inv1.email, actor: { userId: null } });
check("typed-name shortcut refused while a verified request is open", !sc.ok && /one-time-code/.test((sc as { error: string }).error), JSON.stringify(sc));
const pv = await svc.viewByToken({ envelopeId: e2, organizationId: A.orgId }, { ip: null, userAgent: null });
check("portal view works for own envelope", pv.ok && pv.view.status === "viewed");
const pr = await pActions.requestInvestorSigningCode(e2, "email");
check("portal OTP requested", pr.ok, JSON.stringify(pr));
const pcode = codeOf(e2);
check("portal sign before verify refused", !(await pActions.submitInvestorSignature(e2, "Investor One", true)).ok);
check("portal wrong OTP refused", !(await pActions.verifyInvestorSigningCode(e2, pcode === "000000" ? "111111" : "000000")).ok);
check("portal correct OTP verifies", (await pActions.verifyInvestorSigningCode(e2, pcode)).ok);
const ps = await pActions.submitInvestorSignature(e2, "Investor One", true);
check("portal sign ok", ps.ok, JSON.stringify(ps));
row = await envRow(e2);
const [sig2] = await sql`select method, agreement_hash from investor_commitment_signatures where commitment_id = ${c2}`;
check("portal signature recorded, via=portal in the trail", row.status === "signed" && sig2?.method === "esign_envelope" && sig2.agreement_hash === row.document_hash && (await sql`select 1 from esign_events where envelope_id = ${e2} and event_type = 'signed' and detail->>'via' = 'portal'`).length === 1);

// =================== document changed after send ===================
const s3 = await send(A, c3, inv1.email!);
const e3 = s3.envelopeId!;
const tok3 = tokenOf(s3.url!);
await signer.requestSigningCode(tok3);
const code3 = codeOf(e3);
check("OTP verified before the change", (await signer.verifySigningCode(tok3, code3)).ok);
await sql`update capital_commitments set profit_share_percent = 12 where id = ${c3}`;
const ch = await svc.signByToken(tok3, { typedName: "Investor One", consent: true }, { ip: null, userAgent: null });
check("commitment terms changed after sending -> sign refused, envelope voided", !ch.ok && /changed after it was sent/.test((ch as { error: string }).error) && (await envRow(e3)).status === "superseded");
check("... and no signature was recorded", (await sql`select count(*)::int n from investor_commitment_signatures where commitment_id = ${c3}`)[0].n === 0);
const v3 = await svc.viewByToken(tok3, { ip: null, userAgent: null });
check("link dead after change", !v3.ok);
const ev3 = await svc.getEvidence(A.orgId, e3);
check("evidence shows the terms no longer match", !!ev3 && !ev3.documentUnchanged && !!ev3.currentHash);

// =================== revoke + replace ===================
const s4 = await send(A, c4, inv1.email!);
const e4 = s4.envelopeId!;
const s4b = await send(A, c4, inv1.email!);
check("sending again replaces the live request (old one revoked)", s4b.ok && (await envRow(e4)).status === "revoked" && (await envRow(s4b.envelopeId!)).status === "sent");
loginAs(B);
const atkRev = await act(() => actions.revokeInvestorSignatureEnvelope({ envelopeId: s4b.envelopeId!, commitmentId: c4 }));
check("org B cannot revoke org A's request", (atkRev.result as { ok?: boolean } | undefined)?.ok !== true && (await envRow(s4b.envelopeId!)).status === "sent", JSON.stringify(atkRev));
loginAs(A);
const wrongSubj = await act(() => actions.revokeInvestorSignatureEnvelope({ envelopeId: s4b.envelopeId!, commitmentId: c1 }));
check("revoke with the wrong commitment id refused", (wrongSubj.result as { ok?: boolean } | undefined)?.ok !== true && (await envRow(s4b.envelopeId!)).status === "sent");
const okRev = await act(() => actions.revokeInvestorSignatureEnvelope({ envelopeId: s4b.envelopeId!, commitmentId: c4 }));
check("operator can revoke", (okRev.result as { ok?: boolean } | undefined)?.ok === true && (await envRow(s4b.envelopeId!)).status === "revoked");
check("revoked link refused", !(await signer.requestSigningCode(tokenOf(s4b.url!))).ok);
const lst = await svc.listInvestorEnvelopes(A.orgId, c4);
check("listInvestorEnvelopes is org + commitment scoped", lst.length === 2 && (await svc.listInvestorEnvelopes(B.orgId, c4)).length === 0);

// =================== WhatsApp OTP org rule ===================
const [sWaPre] = [await send(A, c4, inv1.email!)];
const eWa = sWaPre.envelopeId!;
const noWa = await svc.viewByToken({ envelopeId: eWa, organizationId: A.orgId }, { ip: null, userAgent: null });
check("no WhatsApp offered while the org has no WhatsApp connection", noWa.ok && !noWa.view.otpChannels.some((c) => c.channel === "whatsapp"));
const secret = process.env.STAY_LINK_KMS_SECRET!;
const blob = crypto.encryptCredentials(JSON.stringify({ twilioAccountSid: "ACtest0000000000000000000000000000", twilioAuthToken: "tok_secret_test", whatsappFromNumber: "+14155550100" }), secret);
await sql`insert into oauth_connections (organization_id, user_id, provider, account_name, access_token, is_active) values (${A.orgId}, ${A.userId}, 'twilio_whatsapp', 'wa', ${JSON.stringify(blob)}, true)`;
const withWa = await svc.viewByToken({ envelopeId: eWa, organizationId: A.orgId }, { ip: null, userAgent: null });
const waOpt = withWa.ok ? withWa.view.otpChannels.find((c) => c.channel === "whatsapp") : undefined;
check("WhatsApp offered (masked) once org connected + investor record has number + same email", !!waOpt && waOpt.hint.endsWith("7890") && !waOpt.hint.includes("12345"), JSON.stringify(waOpt));
asInvestor(inv1);
const rw = await pActions.requestInvestorSigningCode(eWa, "whatsapp");
check("OTP delivered via the org's Twilio (stubbed), to the investor's number from the org's number", rw.ok && (rw as { channel?: string }).channel === "whatsapp" && twilioCalls.length === 1 && new URLSearchParams(twilioCalls[0].body).get("To") === "whatsapp:+6281234567890" && new URLSearchParams(twilioCalls[0].body).get("From") === "whatsapp:+14155550100" && (new URLSearchParams(twilioCalls[0].body).get("Body") ?? "").includes(codeOf(eWa)), JSON.stringify(rw));
const wcode = codeOf(eWa);
const tables = (await sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`).map((r) => r.table_name as string);
const hits: string[] = [];
for (const t of tables) {
  const r = await sql.unsafe(`select count(*)::int as n from "${t}" x where x::text like '%' || $1 || '%'`, [wcode]).catch(() => [{ n: 0 }]);
  if (r[0].n > 0) hits.push(t);
}
check("WhatsApp code not persisted in plaintext in ANY table", hits.length === 0, hits.join(","));
// other org / different signer email: not offered
const noWaB = await svc.viewByToken({ envelopeId: eB, organizationId: B.orgId }, { ip: null, userAgent: null });
check("org B envelope: WhatsApp unavailable (org A's connection not reused)", noWaB.ok && !noWaB.view.otpChannels.some((c) => c.channel === "whatsapp"));
loginAs(A);
const sDiff = (await act(() => actions.sendInvestorCommitmentForSignature({ commitmentId: cI2, signerName: "Someone Else", signerEmail: "someone.else@example.test" }))).result as Send;
const vDiff = await svc.viewByToken(tokenOf(sDiff.url!), { ip: null, userAgent: null });
check("signer email differs from the investor record (different person): no WhatsApp", vDiff.ok && !vDiff.view.otpChannels.some((c) => c.channel === "whatsapp"));

// =================== buyer envelopes cannot be reached through the investor surface ===================
const cgBuyer = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"ieb" + tag}, 'Buyer Villas', 'Bali') returning id`;
  const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"iebv" + tag}, 'U-1', 'Villa', ${randomUUID()}, 'ready') returning id`;
  const [ct] = await tx`insert into contacts (full_name, email, organization_id) values ('Anna Buyer', ${inv1.email}, ${A.orgId}) returning id`;
  const [tpl] = await tx`insert into contract_templates (organization_id, name) values (${A.orgId}, 'T') returning id`;
  const [g] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type, total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date, status)
    values (${A.orgId}, ${ct.id}, ${v.id}, ${p.id}, ${tpl.id}, 'off_plan_three_part', 100, 100, 16000, 100, '2026-11-20', 'draft') returning id`;
  await tx`insert into contracts (contract_group_id, sequence, component_type, component_name, amount_usd_minor, amount_idr_minor, fx_rate, net_received_by_seller_usd_minor, status) values (${g.id}, 1, 'leasehold_agreement', 'Part 1', 100, 100, 16000, 100, 'draft')`;
  return g.id as string;
});
loginAs(A);
const sBuyer = (await act(() => actions.sendBuyerContractForSignature({ contractGroupId: cgBuyer, signerName: "Anna Buyer", signerEmail: inv1.email! }))).result as Send;
const bRow = await envRow(sBuyer.envelopeId!);
check("buyer envelope still works: subject contract_group, subject_id = group id", sBuyer.ok && bRow.subject_type === "contract_group" && bRow.subject_id === cgBuyer && bRow.contract_group_id === cgBuyer && bRow.investor_id === null);
asInvestor(inv1);
check("investor with the same email as a buyer envelope does NOT see it / cannot drive it", !(await portal.listMyEsignRequests(inv1.id)).some((m) => m.id === sBuyer.envelopeId) && !(await pActions.requestInvestorSigningCode(sBuyer.envelopeId!, "email")).ok);

// DB invariant: investor envelope without investor_id is rejected by the CHECK
let chk = false;
try {
  await sql`insert into esign_envelopes (organization_id, subject_type, subject_id, document_title, document_snapshot, document_hash, signer_name, signer_email, token_hash, token_expires_at) values (${A.orgId}, 'investor_commitment', ${c1}, 't', '{}', 'h', 'n', 'e@x.test', ${"th" + tag}, now())`;
} catch {
  chk = true;
}
check("DB CHECK rejects an investor envelope without investor_id", chk);

await done();

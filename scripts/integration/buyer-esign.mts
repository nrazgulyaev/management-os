// Buyer-contract e-signature ceremony on a THROWAWAY local Postgres (after
// drizzle/0224_buyer_esign.sql is applied): send (frozen document hash), emailed
// OTP (hashed at rest, attempts/expiry/cooldown), typed name + consent, evidence
// trail + audit events, token reuse / expiry / revoke, document changed after
// send, and org B attacking org A.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w7d \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/buyer-esign.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("EsA", "developer");
const B = await makeOrg("EsB", "developer");

async function seedGroup(org: string, label: string, status = "draft", parts = 2) {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"es" + label + tag}, 'Esign Villas', 'Uluwatu') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"esv" + label + tag}, ${"U-" + label}, 'Villa', ${randomUUID()}, 'ready') returning id`;
    const [c] = await tx`insert into contacts (full_name, email, organization_id) values ('Anna Buyer', ${`anna-${label}-${tag}@example.test`}, ${org}) returning id`;
    const [tpl] = await tx`insert into contract_templates (organization_id, name) values (${org}, ${'Off-plan ' + label}) returning id`;
    const [g] = await tx`insert into contract_groups (organization_id, contact_id, villa_id, project_id, template_id, group_type,
        total_contract_value_usd_minor, total_contract_value_idr_minor, fx_rate_at_signing, market_price_at_signing_usd_minor, contract_date, status)
        values (${org}, ${c.id}, ${v.id}, ${p.id}, ${tpl.id}, 'off_plan_three_part', 35000000, 560000000000, 16000, 35000000, '2026-11-20', ${status}) returning id`;
    for (let seq = 1; seq <= parts; seq++)
      await tx`insert into contracts (contract_group_id, sequence, component_type, component_name, amount_usd_minor, amount_idr_minor, fx_rate, net_received_by_seller_usd_minor, status)
               values (${g.id}, ${seq}, 'leasehold_agreement', ${"Part " + seq}, 17500000, 280000000000, 16000, 17500000, 'draft')`;
    return g.id as string;
  });
}

const actions = await import("../../src/lib/development/server/esign/esign-actions");
const svc = await import("../../src/lib/development/server/esign/envelope-service");
const signer = await import("../../src/lib/esign/signer-actions");

type Send = { ok: boolean; error?: string; envelopeId?: string; url?: string; delivery?: string };
const tokenOf = (url: string) => url.split("/esign/")[1];
const send = async (group: string, email = "anna.buyer@example.test") =>
  (await act(() => actions.sendBuyerContractForSignature({ contractGroupId: group, signerName: "Anna Buyer", signerEmail: email }))).result as Send;
// The OTP is redacted in dev_notification_delivery_log, so capture it at the
// provider seam (same object getBuyerEsignProvider() returns).
// tsx loads app modules as CJS: require() hits the same instance the service uses.
const { createRequire } = await import("node:module");
const providerMod = createRequire(import.meta.url)("../../src/lib/esign/envelope-provider.ts") as typeof import("../../src/lib/esign/envelope-provider");
const sentCodes = new Map<string, string>();
const origSendOtp = providerMod.internalEsignProvider.sendOtp.bind(providerMod.internalEsignProvider);
providerMod.internalEsignProvider.sendOtp = async (t) => {
  sentCodes.set(t.envelopeId, t.code);
  return origSendOtp(t);
};
async function otpFor(envId: string): Promise<string> {
  return sentCodes.get(envId) ?? "";
}
const env_ = async (id: string) => (await sql`select * from esign_envelopes where id = ${id}`)[0];
const events = async (id: string) => (await sql`select event_type from esign_events where envelope_id = ${id} order by created_at, id`).map((r) => r.event_type as string);
const auditActions = async (id: string) => (await sql`select action from audit_events where entity_id = ${id} order by created_at, id`).map((r) => r.action as string);

// =================== happy path ===================
const g1 = await seedGroup(A.orgId, "1");
loginAs(A);
const s1 = await send(g1);
check("send for signature ok (email dry-run reported honestly)", s1.ok && s1.delivery === "dry_run" && !!s1.url, JSON.stringify(s1));
const e1id = s1.envelopeId!;
const tok1 = tokenOf(s1.url!);
let row = await env_(e1id);
check("token stored only as hash", row.token_hash !== tok1 && !JSON.stringify(row).includes(tok1) && row.token_hash.length === 64);
check("document hash frozen (sha-256 hex) + snapshot stored", /^[0-9a-f]{64}$/.test(row.document_hash) && row.document_snapshot.parts.length === 2);
check("provider internal, status sent", row.provider === "internal" && row.status === "sent");

const v1 = await svc.viewByToken(tok1, { ip: "203.0.113.5", userAgent: "UA-view" });
check("signer view ok -> viewed", v1.ok && v1.view.status === "viewed" && v1.view.documentHash === row.document_hash);
check("view exposes only masked email, no org/ids of others", v1.ok && v1.view.signerEmailMasked === "a***@example.test");

const sign0 = await signer.submitSignature(tok1, "Anna Buyer", true);
check("sign before OTP refused", !sign0.ok);

const req1 = await signer.requestSigningCode(tok1);
check("OTP requested (test mode, not claimed delivered)", req1.ok && (req1 as { testMode?: boolean }).testMode === true && (req1 as { delivered?: boolean }).delivered === false, JSON.stringify(req1));
const code1 = await otpFor(e1id);
check("OTP is 6 digits", /^\d{6}$/.test(code1));
row = await env_(e1id);
check("OTP hashed at rest (no plaintext in envelope)", !!row.otp_hash && !JSON.stringify(row).includes(code1) && row.otp_hash.length === 64);
const req1b = await signer.requestSigningCode(tok1);
check("immediate resend refused (cooldown)", !req1b.ok, JSON.stringify(req1b));

const wrong = code1 === "000000" ? "111111" : "000000";
const bad1 = await signer.verifySigningCode(tok1, wrong);
check("wrong OTP rejected with attempts left", !bad1.ok && /4 attempts left/.test((bad1 as { error: string }).error), JSON.stringify(bad1));
const good1 = await signer.verifySigningCode(tok1, code1);
check("correct OTP verifies", good1.ok);
row = await env_(e1id);
check("status otp_verified, OTP cleared", row.status === "otp_verified" && row.otp_hash === null && !!row.otp_verified_at);

check("sign without consent refused", !(await signer.submitSignature(tok1, "Anna Buyer", false)).ok);
check("sign with empty name refused", !(await signer.submitSignature(tok1, " ", true)).ok);
const signed1 = await svc.signByToken(tok1, { typedName: "  Anna   Buyer ", consent: true }, { ip: "203.0.113.5", userAgent: "UA-sign" });
check("sign ok", signed1.ok, JSON.stringify(signed1));
row = await env_(e1id);
check("evidence captured: name, consent, ip, ua, signed_at", row.status === "signed" && row.typed_name === "Anna Buyer" && /not a\s+certified/.test(row.consent_text) && row.signed_ip === "203.0.113.5" && row.signed_user_agent === "UA-sign" && !!row.signed_at);
const [grp] = await sql`select status, first_signed_at from contract_groups where id = ${g1}`;
check("group -> partial_signed (operator counter-sign remains)", grp.status === "partial_signed" && !!grp.first_signed_at);
const [kids] = await sql`select count(*) filter (where status = 'signed')::int as signed from contracts where contract_group_id = ${g1}`;
check("child parts untouched", kids.signed === 0);
const evs = await events(e1id);
check("event trail complete + ordered", ["sent", "link_emailed", "viewed", "otp_sent", "otp_failed", "otp_verified", "signed"].every((t) => evs.includes(t)) && evs[0] === "sent" && evs.at(-1) === "signed", evs.join(","));
const aud = await auditActions(e1id);
check("audit events recorded at each step", ["esign.envelope.sent", "esign.envelope.viewed", "esign.otp.sent", "esign.otp.failed", "esign.otp.verified", "esign.envelope.signed"].every((a) => aud.includes(a)), aud.join(","));

const reuse = await signer.submitSignature(tok1, "Anna Buyer", true);
check("token reuse (second sign) refused", !reuse.ok && /already been signed/.test((reuse as { error: string }).error));
check("OTP request after signed refused", !(await signer.requestSigningCode(tok1)).ok);
const v1b = await svc.viewByToken(tok1, { ip: null, userAgent: null });
check("view after sign shows signed only", v1b.ok && v1b.view.status === "signed");

const evid = await svc.getEvidence(A.orgId, e1id);
check("evidence bundle: unchanged document + events", !!evid && evid.documentUnchanged && evid.events.length >= 7);

// =================== wrong OTP lockout ===================
const g2 = await seedGroup(A.orgId, "2");
const s2 = await send(g2);
const tok2 = tokenOf(s2.url!);
await signer.requestSigningCode(tok2);
const code2 = await otpFor(s2.envelopeId!);
const wrong2 = code2 === "123456" ? "654321" : "123456";
let last: { ok: boolean; error?: string } = { ok: true };
for (let i = 0; i < 5; i++) last = await signer.verifySigningCode(tok2, wrong2);
check("5 wrong OTPs -> locked", !last.ok && /Too many wrong codes/.test(last.error ?? ""), JSON.stringify(last));
const afterLock = await signer.verifySigningCode(tok2, code2);
check("correct OTP after lockout refused", !afterLock.ok);
check("lockout: attempts capped at 5", (await env_(s2.envelopeId!)).otp_attempts === 5);
await sql`update esign_envelopes set otp_last_sent_at = now() - interval '5 minutes' where id = ${s2.envelopeId}`;
const reissue = await signer.requestSigningCode(tok2);
check("new code resets attempts (resend after cooldown)", reissue.ok);
const code2b = await otpFor(s2.envelopeId!);
check("fresh code verifies after reset", (await signer.verifySigningCode(tok2, code2b)).ok);

// =================== expired OTP ===================
const g3 = await seedGroup(A.orgId, "3");
const s3 = await send(g3);
const tok3 = tokenOf(s3.url!);
await signer.requestSigningCode(tok3);
const code3 = await otpFor(s3.envelopeId!);
await sql`update esign_envelopes set otp_expires_at = now() - interval '1 minute' where id = ${s3.envelopeId}`;
const exp3 = await signer.verifySigningCode(tok3, code3);
check("expired OTP refused", !exp3.ok && /expired/.test((exp3 as { error: string }).error), JSON.stringify(exp3));
check("OTP resend cap enforced", await (async () => {
  await sql`update esign_envelopes set otp_sent_count = 4 where id = ${s3.envelopeId}`;
  const r = await signer.requestSigningCode(tok3);
  return !r.ok && /Too many codes/.test((r as { error: string }).error);
})());

// =================== document changed after send ===================
const g4 = await seedGroup(A.orgId, "4");
const s4 = await send(g4);
const tok4 = tokenOf(s4.url!);
await signer.requestSigningCode(tok4);
const code4 = await otpFor(s4.envelopeId!);
check("verify before change ok", (await signer.verifySigningCode(tok4, code4)).ok);
await sql`update contracts set amount_usd_minor = amount_usd_minor + 1 where contract_group_id = ${g4} and sequence = 1`;
const chg = await signer.submitSignature(tok4, "Anna Buyer", true);
check("document changed after send -> signing refused", !chg.ok && /changed after it was sent/.test((chg as { error: string }).error), JSON.stringify(chg));
const r4 = await env_(s4.envelopeId!);
check("envelope voided (superseded) + not signed", r4.status === "superseded" && !r4.signed_at && /changed/.test(r4.voided_reason ?? ""));
check("voided event + audit", (await events(s4.envelopeId!)).includes("voided") && (await auditActions(s4.envelopeId!)).includes("esign.envelope.voided"));
check("signer page refuses voided link", !(await svc.viewByToken(tok4, { ip: null, userAgent: null })).ok);
const [g4row] = await sql`select status from contract_groups where id = ${g4}`;
check("group untouched by refused signature", g4row.status === "draft");
// change before the signer even starts (cancel a part)
const g4b = await seedGroup(A.orgId, "4b");
const s4b = await send(g4b);
await sql`update contracts set status = 'cancelled' where contract_group_id = ${g4b} and sequence = 2`;
check("part cancelled after send -> request code refused", !(await signer.requestSigningCode(tokenOf(s4b.url!))).ok);
// re-send after change creates a fresh envelope with a new hash
await sql`update contracts set status = 'draft' where contract_group_id = ${g4} and sequence = 2`;
const s4c = await send(g4);
check("re-send after change -> new envelope, new hash", s4c.ok && (await env_(s4c.envelopeId!)).document_hash !== r4.document_hash);

// =================== token expiry / revoke / replace ===================
const g5 = await seedGroup(A.orgId, "5");
const s5 = await send(g5);
await sql`update esign_envelopes set token_expires_at = now() - interval '1 minute' where id = ${s5.envelopeId}`;
check("expired link refused (view + otp + sign)", !(await svc.viewByToken(tokenOf(s5.url!), { ip: null, userAgent: null })).ok && !(await signer.requestSigningCode(tokenOf(s5.url!))).ok && !(await signer.submitSignature(tokenOf(s5.url!), "Anna Buyer", true)).ok);
check("expired envelope can be replaced by a new send", (await send(g5)).ok);

const g6 = await seedGroup(A.orgId, "6");
const s6a = await send(g6);
const s6b = await send(g6);
check("second send replaces the first (old revoked, token dead)", s6b.ok && (await env_(s6a.envelopeId!)).status === "revoked" && !(await svc.viewByToken(tokenOf(s6a.url!), { ip: null, userAgent: null })).ok);
const rv = await act(() => actions.revokeBuyerSignatureEnvelope({ envelopeId: s6b.envelopeId!, contractGroupId: g6 }));
check("operator revoke ok + link dead", (rv.result as { ok?: boolean })?.ok === true && !(await svc.viewByToken(tokenOf(s6b.url!), { ip: null, userAgent: null })).ok);
check("garbage tokens not found", !(await svc.viewByToken("x".repeat(43), { ip: null, userAgent: null })).ok && !(await signer.requestSigningCode("short")).ok);

// validation + state gates
check("bad email refused", !(await send(g6, "not-an-email")).ok);
const gDone = await seedGroup(A.orgId, "7", "cancelled");
check("cancelled contract cannot be sent", !(await send(gDone)).ok);
check("unknown group refused", !(await send(randomUUID())).ok);

// =================== org B attacks org A ===================
const g8 = await seedGroup(A.orgId, "8");
const s8 = await send(g8);
loginAs(B);
const atkSend = await send(g8, "evil@example.test");
check("B cannot send A's contract for signature", !atkSend.ok, JSON.stringify(atkSend));
const atkRevoke = await act(() => actions.revokeBuyerSignatureEnvelope({ envelopeId: s8.envelopeId!, contractGroupId: g8 }));
check("B cannot revoke A's envelope", (atkRevoke.result as { ok?: boolean })?.ok === false && (await env_(s8.envelopeId!)).status === "sent");
check("B cannot read A's evidence", (await svc.getEvidence(B.orgId, s8.envelopeId!)) === null);
check("B list of A's group is empty", (await svc.listEnvelopes(B.orgId, g8)).length === 0);
check("no envelope created for B", (await sql`select 1 from esign_envelopes where signer_email = 'evil@example.test'`).length === 0);
loginAs(A);
check("A still sees own evidence + list", !!(await svc.getEvidence(A.orgId, s8.envelopeId!)) && (await svc.listEnvelopes(A.orgId, g8)).length === 1);
// a token only reveals its own envelope
const vA = await svc.viewByToken(tokenOf(s8.url!), { ip: null, userAgent: null });
check("token view exposes only its own document", vA.ok && vA.view.snapshot.contractGroupId === g8);

// =================== secrets never persisted in the delivery log ===================
{
  const leaked = await sql`select body from dev_notification_delivery_log where template_name in ('esign_otp','esign_link') and (body ~ 'code is [0-9]{6}' or body like '%/esign/%')`;
  check("OTP codes and signing links are redacted in delivery log", leaked.length === 0, String(leaked.length));
}

await done();

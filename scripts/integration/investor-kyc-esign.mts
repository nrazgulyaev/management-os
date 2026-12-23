// Phase 4 #3 — investor KYC + e-signature core, run against a THROWAWAY local
// Postgres (refuses any other URL). Needs migration 0195 applied. Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t_esign \
//     npx tsx --conditions=react-server scripts/integration/investor-kyc-esign.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { getDb } = await import("../../src/lib/db/client");
const core = await import("../../src/lib/investor-kyc/core");
const { hashAgreementPayload } = await import("../../src/lib/esign/agreement");
const db = getDb()!;

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => {
  console.log(ok ? "PASS" : "FAIL", name, extra);
  if (!ok) fails++;
};
const tag = Math.random().toString(36).slice(2, 8);
const actorInv = { userId: null, ipAddress: "203.0.113.7", userAgent: "test-agent" };
const actorOp = { userId: null, ipAddress: "198.51.100.1", userAgent: "op-agent" };

await sql`set session_replication_role = replica`;
const mkOrg = async (c: string) =>
  (await sql`insert into organizations (organization_code, name, organization_type) values (${c + tag}, ${c}, 'developer_client') returning id`)[0];
const org = await mkOrg("A");
const org2 = await mkOrg("B");
const mkInv = async (o: string, code: string, entity: string) =>
  (await sql`insert into investors (organization_id, investor_code, investor_type, legal_name, legal_entity_type) values (${o}, ${code + tag}, 'lp_private', ${"Investor " + code}, ${entity}) returning id`)[0];
const invA = await mkInv(org.id, "IA", "individual");
const invB = await mkInv(org.id, "IB", "individual");
const invC = await mkInv(org.id, "IC", "pt_pma");
const invX = await mkInv(org2.id, "IX", "individual");
const mkCommit = async (o: string, inv: string, code: string) =>
  (await sql`insert into capital_commitments (organization_id, investor_id, commitment_code, committed_amount_minor, committed_currency, committed_amount_usd_minor, fx_rate_at_commitment, profit_share_percent)
    values (${o}, ${inv}, ${code + tag}, 10000000, 'USD', 10000000, 1, 12.5) returning id`)[0];
const cA = await mkCommit(org.id, invA.id, "CA");
const cB = await mkCommit(org.id, invB.id, "CB");
await sql`set session_replication_role = origin`;

const kycStatus = async (id: string) => (await sql`select kyc_status, kyc_rejection_reason from investors where id=${id}`)[0];
const stage = (inv: string, o: string, kind: string, n = 1) =>
  core.stageKycDocumentCore(db, {
    organizationId: o, investorId: inv, docKind: kind,
    path: `org/${o}/investor_kyc/${inv}/${crypto.randomUUID()}.pdf`,
    fileName: `${kind}-${n}.pdf`, mimeType: "application/pdf", sizeBytes: 1000, uploadedBy: null,
  });
const sign = (inv: string, o: string, c: string, name = "Investor A", consent = true) =>
  core.signCommitmentCore(db, { organizationId: o, investorId: inv, commitmentId: c, typedName: name, consent, signerEmail: "a@example.com", actor: actorInv });
const gate = async (o: string, inv: string) => core.assertInvestorKycCleared(db, o, inv).then(() => true, (e: Error) => e.message);

// A — gate blocks while not_started; signing blocked with clear message
const gA = await gate(org.id, invA.id);
check("A gate blocks not_started", typeof gA === "string" && /KYC not approved/.test(gA), String(gA));
const sA0 = await sign(invA.id, org.id, cA.id);
check("A sign blocked before KYC approval", !sA0.ok && /KYC/.test(sA0.ok ? "" : sA0.error), sA0.ok ? "" : sA0.error);

// B — submit requires all docs; stage path validation
const sb0 = await core.submitKycCore(db, { organizationId: org.id, investorId: invA.id, actor: actorInv });
check("B submit without docs refused", !sb0.ok && /missing/.test(sb0.ok ? "" : sb0.error));
const bad = await core.stageKycDocumentCore(db, {
  organizationId: org.id, investorId: invA.id, docKind: "id_document",
  path: `org/${org.id}/investor_kyc/${invB.id}/${crypto.randomUUID()}.pdf`, fileName: "x.pdf", mimeType: "application/pdf", sizeBytes: 10, uploadedBy: null,
});
check("B client-supplied path of another investor refused", !bad.ok && /not recognised/.test(bad.ok ? "" : bad.error));
const bad2 = await core.stageKycDocumentCore(db, {
  organizationId: org.id, investorId: invA.id, docKind: "id_document",
  path: `org/${org.id}/investor_kyc/${invA.id}/../../evil.pdf`, fileName: "x.pdf", mimeType: "application/pdf", sizeBytes: 10, uploadedBy: null,
});
check("B traversal path refused", !bad2.ok);
const badKind = await stage(invA.id, org.id, "company_deed");
check("B company doc not accepted for individual", !badKind.ok);
const s1 = await stage(invA.id, org.id, "id_document");
const s1b = await stage(invA.id, org.id, "id_document", 2); // replace
const s2 = await stage(invA.id, org.id, "proof_of_address");
const stagedCount = (await sql`select count(*)::int n from investor_kyc_documents where investor_id=${invA.id} and submission_id is null`)[0].n;
check("B stage + replace keeps one staged per kind", s1.ok && s1b.ok && s2.ok && stagedCount === 2, `staged=${stagedCount}`);
const archived = (await sql`select count(*)::int n from documents where entity_id=${invA.id} and status='archived'`)[0].n;
check("B replaced doc archived", archived === 1);
const docRow = (await sql`select visibility, organization_id from documents where entity_id=${invA.id} and status='active' limit 1`)[0];
check("B kyc docs operator_only + org-stamped", docRow.visibility === "operator_only" && docRow.organization_id === org.id);

// C — submit, double submit, state
const sub = await core.submitKycCore(db, { organizationId: org.id, investorId: invA.id, actor: actorInv });
check("C submit ok -> submitted", sub.ok && (await kycStatus(invA.id)).kyc_status === "submitted");
const sub2 = await core.submitKycCore(db, { organizationId: org.id, investorId: invA.id, actor: actorInv });
check("C double submit refused", !sub2.ok);
const stageLocked = await stage(invA.id, org.id, "id_document", 3);
check("C documents locked while under review", !stageLocked.ok);
const gC = await gate(org.id, invA.id);
check("C gate still blocks while submitted", typeof gC === "string");
const sA1 = await sign(invA.id, org.id, cA.id);
check("C sign blocked while submitted", !sA1.ok);

// D — review: other org cannot, reject needs reason, reject -> resubmit -> approve
const rOther = await core.reviewKycCore(db, { organizationId: org2.id, investorId: invA.id, decision: "approve", actor: actorOp });
check("D other org cannot review", !rOther.ok && (await kycStatus(invA.id)).kyc_status === "submitted");
const rNoReason = await core.reviewKycCore(db, { organizationId: org.id, investorId: invA.id, decision: "reject", reason: " ", actor: actorOp });
check("D reject needs reason", !rNoReason.ok);
const rRej = await core.reviewKycCore(db, { organizationId: org.id, investorId: invA.id, decision: "reject", reason: "Passport photo is unreadable", actor: actorOp });
const stR = await kycStatus(invA.id);
check("D reject -> rejected with reason", rRej.ok && stR.kyc_status === "rejected" && /unreadable/.test(stR.kyc_rejection_reason));
const rAgain = await core.reviewKycCore(db, { organizationId: org.id, investorId: invA.id, decision: "approve", actor: actorOp });
check("D cannot decide a non-submitted record", !rAgain.ok);
await stage(invA.id, org.id, "id_document", 4);
await stage(invA.id, org.id, "proof_of_address", 4);
const sub3 = await core.submitKycCore(db, { organizationId: org.id, investorId: invA.id, actor: actorInv });
check("D re-submit after rejection ok", sub3.ok);
const rApp = await core.reviewKycCore(db, { organizationId: org.id, investorId: invA.id, decision: "approve", actor: actorOp });
check("D approve -> approved", rApp.ok && (await kycStatus(invA.id)).kyc_status === "approved");
const [c1, c2] = await Promise.all([
  core.reviewKycCore(db, { organizationId: org.id, investorId: invC.id, decision: "approve", actor: actorOp }),
  core.reviewKycCore(db, { organizationId: org.id, investorId: invC.id, decision: "approve", actor: actorOp }),
]);
check("D review of never-submitted investor refused", !c1.ok && !c2.ok);
const hist = (await sql`select status from investor_kyc_submissions where investor_id=${invA.id} order by submitted_at`).map((r) => r.status);
check("D submission history kept", hist.join(",") === "rejected,approved", hist.join(","));
const audits = (await sql`select action from audit_events where entity_id=${invA.id} and action like 'investor.kyc_%' order by created_at`).map((r) => r.action);
check("D audit trail written", audits.includes("investor.kyc_submitted") && audits.includes("investor.kyc_rejected") && audits.includes("investor.kyc_approved"), audits.join(","));

// E — e-sign: own commitment ok; others' / cross-org refused; double sign refused
check("E gate clears after approval", (await gate(org.id, invA.id)) === true);
const sBad = await sign(invA.id, org.id, cB.id);
check("E cannot sign another investor's commitment", !sBad.ok && /not found/i.test(sBad.ok ? "" : sBad.error), sBad.ok ? "" : sBad.error);
const sXorg = await sign(invA.id, org2.id, cA.id);
check("E cross-org scope refused", !sXorg.ok);
const sNoConsent = await sign(invA.id, org.id, cA.id, "Investor A", false);
check("E consent required", !sNoConsent.ok);
const sShort = await sign(invA.id, org.id, cA.id, " ");
check("E name required", !sShort.ok);
const sOk = await sign(invA.id, org.id, cA.id);
const sigRow = (await sql`select * from investor_commitment_signatures where commitment_id=${cA.id}`)[0];
check("E investor signs own commitment", sOk.ok && sigRow?.signer_name === "Investor A" && sigRow.method === "typed_name" && sigRow.ip_address === "203.0.113.7" && sigRow.user_agent === "test-agent");
const cm = (await sql`select signed_at, status from capital_commitments where id=${cA.id}`)[0];
check("E commitment signed_at set, status stays active", cm.signed_at != null && cm.status === "active");
const sDouble = await sign(invA.id, org.id, cA.id);
check("E double sign refused", !sDouble.ok && /already signed/.test(sDouble.ok ? "" : sDouble.error));
const nSig = (await sql`select count(*)::int n from investor_commitment_signatures where commitment_id=${cA.id}`)[0].n;
check("E still exactly one signature row", nSig === 1);
const uq = await sql`insert into investor_commitment_signatures (organization_id, commitment_id, investor_id, investor_code, signer_name, consent_text, agreement_hash, agreement_payload) values (${org.id}, ${cA.id}, ${invA.id}, 'x', 'x', 'x', 'x', '{}')`.then(() => false, () => true);
check("E DB unique(commitment, investor) enforced", uq);
check("E audit event for signature", (await sql`select count(*)::int n from audit_events where entity_id=${cA.id} and action='capital_commitment.investor_signed'`)[0].n === 1);

// F — hash: stored hash == recomputed from stored payload; stable & sensitive
const recomputed = hashAgreementPayload(sigRow.agreement_payload);
check("F stored hash re-verifies from stored payload", recomputed === sigRow.agreement_hash && /^[0-9a-f]{64}$/.test(recomputed));
const tweaked = { ...sigRow.agreement_payload, committedAmountMinor: "10000001" };
check("F hash changes when a term changes", hashAgreementPayload(tweaked) !== sigRow.agreement_hash);
const reordered = Object.fromEntries(Object.entries(sigRow.agreement_payload).reverse());
check("F hash independent of key order", hashAgreementPayload(reordered as never) === sigRow.agreement_hash);

// G — override path + closed commitment + capital-call blocker list
const gB = await gate(org.id, invB.id);
check("G unverified investor B blocked", typeof gB === "string");
const blocked = await core.listKycBlockedInvestors(db, org.id, [invA.id, invB.id, invC.id]);
check("G blocker list names B and C, not A", blocked.length === 2 && !blocked.some((b) => b.legalName === "Investor IA"), JSON.stringify(blocked.map((b) => b.investorCode)));
const oShort = await core.setKycOverrideCore(db, { organizationId: org.id, investorId: invB.id, reason: "ok", actor: actorOp });
check("G override needs a real reason", !oShort.ok);
const oX = await core.setKycOverrideCore(db, { organizationId: org2.id, investorId: invB.id, reason: "verified offline by counsel", actor: actorOp });
check("G other org cannot override", !oX.ok);
const oOk = await core.setKycOverrideCore(db, { organizationId: org.id, investorId: invB.id, reason: "verified offline by counsel", actor: actorOp });
check("G override granted + gate clears", oOk.ok && (await gate(org.id, invB.id)) === true);
const sB = await sign(invB.id, org.id, cB.id, "Investor B");
check("G override lets investor sign (audited)", sB.ok && (await sql`select count(*)::int n from audit_events where entity_id=${invB.id} and action='investor.kyc_override_granted'`)[0].n === 1);
const oClr = await core.setKycOverrideCore(db, { organizationId: org.id, investorId: invB.id, reason: null, actor: actorOp });
check("G override can be cleared", oClr.ok && typeof (await gate(org.id, invB.id)) === "string");
await sql`update capital_commitments set status='cancelled' where id=${cB.id}`;
const cancelledSign = await sign(invB.id, org.id, cB.id, "Investor B");
check("G cancelled commitment cannot be signed", !cancelledSign.ok);
check("G gate: cross-org investor reads not found", (await gate(org2.id, invA.id)) === "Investor not found in your organization.");

// H — overview reads are org scoped
const ov = await core.getKycOverview(db, org.id, invA.id);
const ovX = await core.getKycOverview(db, org2.id, invA.id);
check("H overview scoped (own ok, other org null)", ov?.kycStatus === "approved" && ov.history.length === 2 && ovX === null);
const sigs = await core.listInvestorSignatures(db, org2.id, invA.id);
check("H signature list scoped", sigs.length === 0 && (await core.listInvestorSignatures(db, org.id, invA.id)).length === 1);

await sql.end();
console.log(fails === 0 ? "ALL PASS" : `${fails} FAILED`);
process.exit(fails === 0 ? 0 : 1);

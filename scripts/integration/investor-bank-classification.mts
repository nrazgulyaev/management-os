// Wave 10 D — investor payout-account approval + cooling-off + classification.
// Local DB only (migration 0238 applied). Run:
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//     DATABASE_URL=postgres://postgres@localhost:54329/t_w10d \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/investor-bank-classification.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("BankA", "developer", ["director"]);
const B = await makeOrg("BankB", "developer", ["director"]);
const acct = await makeOrg("BankAcct", "developer", ["accountant"]);
await sql`update app_users set organization_id = ${A.orgId} where id = ${acct.userId}`;
// second GP in org A
const gp2 = await makeOrg("BankGp2", "developer", ["finance_manager"]);
await sql`update app_users set organization_id = ${A.orgId} where id = ${gp2.userId}`;

const { getDb } = await import("../../src/lib/db/client");
const core = await import("../../src/lib/investor-bank/core");
const gpActions = await import("../../src/lib/development/server/investor-bank-actions");
const portalActions = await import("../../src/lib/investor-portal/bank-actions");
const db = getDb()!;

// investors + portal users
await sql`set session_replication_role = replica`;
const mkInv = async (org: string, code: string) =>
  (await sql`insert into investors (organization_id, investor_code, investor_type, legal_name, contact_email) values (${org}, ${code + tag}, 'lp_private', ${"Inv " + code}, ${code.toLowerCase() + tag + "@inv.test"}) returning id`)[0].id as string;
const invA = await mkInv(A.orgId, "IA");
const invA2 = await mkInv(A.orgId, "IA2");
const invB = await mkInv(B.orgId, "IB");
await sql`set session_replication_role = origin`;
async function portalUser(org: string, inv: string, label: string) {
  const authId = randomUUID();
  const email = `${label}${tag}@inv.test`;
  await sql`insert into auth.users (id) values (${authId})`;
  const [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id, investor_id) values (${authId}, ${email}, ${label}, ${org}, ${inv}) returning id`;
  await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = 'investor_viewer'`;
  return { orgId: org, userId: u.id as string, authId, email };
}
const pA = await portalUser(A.orgId, invA, "pa");
const pA2 = await portalUser(A.orgId, invA2, "pa2");
const pB = await portalUser(B.orgId, invB, "pb");

const NUM = "1234567890123456";
const fields = { holderName: "Jane Doe", bankName: "Bank Central", accountNumber: NUM, swiftCode: "CENAIDJA", currency: "USD", country: "ID" };
const actorA = { appUserId: pA.userId };

// 1. submit via portal action -> pending; encrypted; not usable
loginAs(pA);
const s1 = await act(() => portalActions.submitPayoutAccountRequestAction(fields));
check("submit ok", s1.result?.ok === true, JSON.stringify(s1));
const req1 = (await sql`select * from investor_bank_account_requests where investor_id = ${invA}`)[0];
check("stored pending", req1?.status === "pending");
check("account number not plaintext", !JSON.stringify(req1).includes(NUM) && req1.account_last4 === "3456");
const u0 = await core.getUsablePayoutAccount(db, A.orgId, invA);
check("pending request NOT usable for payout", !u0.ok);
const s1b = await act(() => portalActions.submitPayoutAccountRequestAction({ ...fields, accountNumber: "9999888877776666" }));
check("second pending refused", s1b.result?.ok === false);
const bad = await act(() => portalActions.submitPayoutAccountRequestAction({ ...fields, currency: "XX" }));
check("invalid input refused", bad.result?.ok === false);

// 2. self-approval refused: submitter also holds a director role
const selfRoleUser = await sql`insert into user_roles (user_id, role_id) select ${pA.userId}, id from roles where key = 'director' returning user_id`;
check("setup: submitter has GP role", selfRoleUser.length === 1);
loginAs(pA);
const self = await act(() => gpActions.approvePayoutAccountAction(req1.id));
check("self-approval refused", self.result?.ok === false && /submitted yourself/.test((self.result as { error: string }).error), JSON.stringify(self));
await sql`delete from user_roles where user_id = ${pA.userId} and role_id = (select id from roles where key='director')`;

// 3. permission + cross-org attacks
loginAs(acct);
const noPerm = await act(() => gpActions.approvePayoutAccountAction(req1.id));
check("accountant (no investors.manage) refused", !!noPerm.error, JSON.stringify(noPerm));
loginAs(B);
const crossGp = await act(() => gpActions.approvePayoutAccountAction(req1.id));
check("org B GP cannot approve org A request", crossGp.result?.ok === false && /not found/i.test((crossGp.result as { error: string }).error), JSON.stringify(crossGp));
const crossRej = await act(() => gpActions.rejectPayoutAccountAction(req1.id, "nope nope"));
check("org B GP cannot reject org A request", crossRej.result?.ok === false);
const crossCls = await act(() => gpActions.saveInvestorClassificationAction(invA, { investorKind: "company", residencyStatus: "resident", accreditation: "none", isPep: false }));
check("org B GP cannot classify org A investor", crossCls.result?.ok === false);
loginAs(pB);
const crossCancel = await act(() => portalActions.cancelPayoutAccountRequestAction(req1.id));
check("investor B cannot cancel investor A request", crossCancel.result?.ok === false);
loginAs(pA2);
const sameOrgCancel = await act(() => portalActions.cancelPayoutAccountRequestAction(req1.id));
check("investor A2 (same org) cannot cancel investor A request", sameOrgCancel.result?.ok === false);
check("request still pending after attacks", (await sql`select status from investor_bank_account_requests where id=${req1.id}`)[0].status === "pending");
const coreCross = await core.decideBankRequestCore(db, { organizationId: B.orgId, requestId: req1.id, decision: "approve", actor: { appUserId: B.userId } });
check("core: wrong org refused", !coreCross.ok);

// 4. approval by another GP -> approved but cooling-off blocks payout use
loginAs(A);
const ap = await act(() => gpActions.approvePayoutAccountAction(req1.id));
check("approve by another GP ok", ap.result?.ok === true, JSON.stringify(ap));
const r1 = (await sql`select status, usable_from, decided_at, decided_by_app_user_id from investor_bank_account_requests where id=${req1.id}`)[0];
check("usable_from = decided_at + 24h", Math.abs(new Date(r1.usable_from).getTime() - new Date(r1.decided_at).getTime() - 24 * 3600_000) < 2000 && r1.decided_by_app_user_id === A.userId);
const now = new Date();
const uCool = await core.getUsablePayoutAccount(db, A.orgId, invA, now);
check("cooling-off blocks payout use", !uCool.ok && /cooling-off/.test(uCool.ok ? "" : uCool.error));
const u23 = await core.getUsablePayoutAccount(db, A.orgId, invA, new Date(now.getTime() + 23 * 3600_000));
check("still blocked at 23h", !u23.ok);
const u25 = await core.getUsablePayoutAccount(db, A.orgId, invA, new Date(now.getTime() + 25 * 3600_000));
check("usable after 24h; number decrypts", u25.ok && u25.accountNumber === NUM && u25.requestId === req1.id);
const uOtherInv = await core.getUsablePayoutAccount(db, A.orgId, invA2, new Date(now.getTime() + 25 * 3600_000));
check("other investor has no usable account", !uOtherInv.ok);
const uOtherOrg = await core.getUsablePayoutAccount(db, B.orgId, invA, new Date(now.getTime() + 25 * 3600_000));
check("wrong org sees no account", !uOtherOrg.ok);
const reDecide = await core.decideBankRequestCore(db, { organizationId: A.orgId, requestId: req1.id, decision: "reject", note: "late reject", actor: { appUserId: gp2.userId } });
check("already-decided cannot be re-decided", !reDecide.ok);

// 5. new account: old stays usable during new cooling-off
loginAs(pA);
const s2 = await act(() => portalActions.submitPayoutAccountRequestAction({ ...fields, accountNumber: "7777666655554444", bankName: "Other Bank" }));
check("second request after first decided ok", s2.result?.ok === true);
const req2 = (await sql`select id from investor_bank_account_requests where investor_id=${invA} and status='pending'`)[0];
const t0 = new Date(now.getTime() + 30 * 3600_000);
const ap2 = await core.decideBankRequestCore(db, { organizationId: A.orgId, requestId: req2.id, decision: "approve", actor: { appUserId: gp2.userId }, now: t0 });
check("approve second", ap2.ok);
const uMid = await core.getUsablePayoutAccount(db, A.orgId, invA, new Date(t0.getTime() + 3600_000));
check("old account still used while new cools off", uMid.ok && uMid.accountNumber === NUM);
const uNew = await core.getUsablePayoutAccount(db, A.orgId, invA, new Date(t0.getTime() + 25 * 3600_000));
check("new account used after cooling-off", uNew.ok && uNew.accountNumber === "7777666655554444");
const sum = await core.getPayoutAccountSummary(db, A.orgId, invA, new Date(t0.getTime() + 3600_000));
check("summary masked (last 4 only)", sum.active?.accountMasked === "•••• 3456" && sum.coolingOff?.accountMasked === "•••• 4444" && !JSON.stringify(sum).includes(NUM));

// 6. reject path (needs reason), cancel path
loginAs(pA);
const s3 = await act(() => portalActions.submitPayoutAccountRequestAction({ ...fields, accountNumber: "5555444433332222" }));
const req3 = (await sql`select id from investor_bank_account_requests where investor_id=${invA} and status='pending'`)[0];
loginAs(A);
const rejNoReason = await act(() => gpActions.rejectPayoutAccountAction(req3.id, ""));
check("reject needs a reason", rejNoReason.result?.ok === false);
const rej = await act(() => gpActions.rejectPayoutAccountAction(req3.id, "Name mismatch"));
check("reject ok", rej.result?.ok === true && s3.result?.ok === true);
const uRej = await core.getUsablePayoutAccount(db, A.orgId, invA, new Date(t0.getTime() + 100 * 3600_000));
check("rejected account never used", uRej.ok && uRej.accountNumber !== "5555444433332222");
loginAs(pA);
await act(() => portalActions.submitPayoutAccountRequestAction({ ...fields, accountNumber: "1111000011110000" }));
const req4 = (await sql`select id from investor_bank_account_requests where investor_id=${invA} and status='pending'`)[0];
const can = await act(() => portalActions.cancelPayoutAccountRequestAction(req4.id));
check("investor can cancel own pending", can.result?.ok === true);

// 7. audit trail masks numbers; notifications/email carry no numbers
const audits = await sql`select action, metadata::text as m, before::text as b, after::text as a from audit_events where organization_id = ${A.orgId} and entity_id = ${invA} and action like 'investor.bank_account%'`;
const actions = new Set(audits.map((r) => r.action));
check("audit: requested/approved/rejected/cancelled recorded", ["investor.bank_account_requested", "investor.bank_account_approved", "investor.bank_account_rejected", "investor.bank_account_request_cancelled"].every((a) => actions.has(a)), [...actions].join(","));
const allAudit = JSON.stringify(audits);
check("audit has no full account number / ciphertext", !/1234567890123456|7777666655554444|5555444433332222|1111000011110000/.test(allAudit) && !allAudit.includes(req1.account_number_enc) && /•••• 3456/.test(allAudit));
const mails = await sql`select recipient_address, template_name, status, subject, body from dev_notification_delivery_log where trigger_entity_type = 'investor_bank_account_request' and organization_id = ${A.orgId}`;
check("emails logged for submit/approve/reject", ["investor_bank_submitted", "investor_bank_approved", "investor_bank_rejected"].every((t) => mails.some((m) => m.template_name === t)), mails.map((m) => m.template_name).join(","));
check("emails: no full numbers, contain warning", !/\d{8,}/.test(JSON.stringify(mails)) && mails.every((m) => /wasn't you/.test(String(m.body))));
const notifs = await sql`select template_key, body from notification_queue where organization_id = ${A.orgId} and template_key like 'investor_bank_%'`;
check("in-app notifications queued (investor + GP review)", notifs.some((n) => n.template_key === "investor_bank_submitted") && notifs.some((n) => n.template_key === "investor_bank_review") && notifs.some((n) => n.template_key === "investor_bank_approved"), notifs.map((n) => n.template_key).join(","));
check("notifications carry no full number", !/\d{8,}/.test(JSON.stringify(notifs)));

// 8. classification
loginAs(A);
const badCls = await act(() => gpActions.saveInvestorClassificationAction(invA, { investorKind: "company", residencyStatus: "resident", accreditation: "accredited", isPep: false }));
check("accredited needs evidence", badCls.result?.ok === false);
const okCls = await act(() => gpActions.saveInvestorClassificationAction(invA, { investorKind: "company", residencyStatus: "non_resident", taxResidencyCountry: "au", accreditation: "professional", accreditationEvidence: "Licensed fund manager letter", isPep: true, pepNote: "Relative of minister", sourceOfFunds: "Sale of business" }));
check("classification saved", okCls.result?.ok === true, JSON.stringify(okCls));
const cl = await core.getClassification(db, A.orgId, invA);
check("classification values", cl?.investorKind === "company" && cl.taxResidencyCountry === "AU" && cl.isPep === true && cl.accreditation === "professional");
check("classification org-scoped read", (await core.getClassification(db, B.orgId, invA)) === null && (await core.getClassification(db, A.orgId, invA2)) === null);
const cAud = await sql`select count(*)::int n from audit_events where organization_id=${A.orgId} and entity_id=${invA} and action='investor.classification_updated'`;
check("classification audited", cAud[0].n === 1);
loginAs(acct);
const clsNoPerm = await act(() => gpActions.saveInvestorClassificationAction(invA, { investorKind: "individual", residencyStatus: "resident", accreditation: "none", isPep: false }));
check("classification needs investors.manage", !!clsNoPerm.error);
void actorA;
await done();

// Wave 11 / A — shared identity-document capability on a THROWAWAY local
// Postgres (after drizzle/0240_identity_documents.sql is applied): buyer-portal
// upload + submit + staff review, investor KYC mirroring, guest per-adult
// upload via a verified stay token, audited staff view, cross-subject /
// cross-org attacks, retention purge (idempotent + dry-run) and job dispatch.
// Run (from repo root):
//   env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test STAY_LINK_KMS_SECRET=test-secret-test-secret-test-secret-1234 \
//     NODE_OPTIONS="--require <bigint.cjs>" DATABASE_URL=postgres://postgres@localhost:54329/t_w11a \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/identity-docs.mts
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const req = createRequire(import.meta.url);
const storageMod = req("../../src/lib/identity-docs/storage.ts");
const coreMod = req("../../src/lib/identity-docs/core.ts");
const staff = req("../../src/lib/identity-docs/staff-actions.ts");
const buyerIdAct = req("../../src/lib/buyer-portal/identity-actions.ts");
const buyerKyc = req("../../src/lib/buyer-portal/kyc-actions.ts");
const guestIdAct = req("../../src/features/checkins/guest-identity-actions.ts");
const guestAct = req("../../src/features/checkins/guest-actions.ts");
const invKycCore = req("../../src/lib/investor-kyc/core.ts");
const tokenMod = req("../../src/features/guest-stays/token.ts");
const dbMod = req("../../src/lib/db/client.ts");
const jobs = req("../../src/features/jobs/execute.ts");

// ── in-memory storage stub ────────────────────────────────────────────────
const objects = new Set<string>();
const removed: string[] = [];
let configured = true;
storageMod._setIdentityStorageForTest({
  get configured() { return configured; },
  async createSignedUpload(path: string) { return configured ? { signedUrl: `https://stub.test/up/${path}` } : null; },
  async exists(path: string) { return objects.has(path); },
  async createSignedView(path: string, ttl: number) { return objects.has(path) ? `https://stub.test/view/${path}?ttl=${ttl}` : null; },
  async remove(paths: string[]) { for (const p of paths) { objects.delete(p); removed.push(p); } return { ok: true }; },
});
const put = (path: string) => objects.add(path); // the browser PUT to the signed URL

const A = await makeOrg("IdA", "management");
const B = await makeOrg("IdB", "management");
const db = dbMod.requireDb();

const today = new Date();
const dayStr = (offsetDays: number) => new Date(today.getTime() + offsetDays * 86400000).toISOString().slice(0, 10);
const futureExpiry = dayStr(365 * 3);
const meta = (over: Record<string, unknown> = {}) => ({ docType: "passport", country: "AU", expiryDate: futureExpiry, documentNumber: "N1234567890", ...over });

// ── seed ──────────────────────────────────────────────────────────────────
const seeded = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mkVilla = async (org: string, k: string) => {
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"id" + k + tag}, 'Id Villas', 'Uluwatu') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"idv" + k + tag}, ${"V-" + k}, 'Villa', ${randomUUID()}, 'ready') returning id`;
    return v.id as string;
  };
  const vA = await mkVilla(A.orgId, "a");
  const vB = await mkVilla(B.orgId, "b");
  const mkBooking = async (org: string, villa: string, code: string, adults: number, checkIn: string, checkOut: string) =>
    (await tx`insert into bookings (villa_id, organization_id, booking_code, check_in, check_out, nights, gross_amount, adults) values (${villa}, ${org}, ${code + tag}, ${checkIn}, ${checkOut}, 3, 100, ${adults}) returning id`)[0].id as string;
  const bkA = await mkBooking(A.orgId, vA, "BA", 2, dayStr(-100), dayStr(-97)); // checked out 97 days ago, 2 adults
  const bkA2 = await mkBooking(A.orgId, vA, "BA2", 1, dayStr(-5), dayStr(-2)); // checked out 2 days ago
  const bkB = await mkBooking(B.orgId, vB, "BB", 1, dayStr(-100), dayStr(-97));
  const mkToken = async (org: string, booking: string) => {
    const raw = tokenMod.generateStayToken();
    const [t] = await tx`insert into guest_stay_tokens (booking_id, organization_id, token_hash, token_prefix, status, expires_at) values (${booking}, ${org}, ${tokenMod.hashStayToken(raw)}, ${raw.slice(0, 8)}, 'active', ${new Date(Date.now() + 86400000 * 30)}) returning id`;
    await tx`insert into guest_stay_token_verifications (guest_stay_token_id, verification_code_hash, channel, status, expires_at) values (${t.id}, 'x', 'email', 'verified', ${new Date(Date.now() + 86400000)})`;
    return raw as string;
  };
  const tokA = await mkToken(A.orgId, bkA);
  const tokA2 = await mkToken(A.orgId, bkA2);
  const tokB = await mkToken(B.orgId, bkB);
  const mkBuyer = async (org: string, code: string) => {
    const authId = randomUUID();
    const [b] = await tx`insert into buyers (organization_id, buyer_code, display_name, supabase_user_id, portal_access_enabled) values (${org}, ${code + tag}, ${"Buyer " + code}, ${authId}, true) returning id`;
    return { id: b.id as string, authId };
  };
  const buyA1 = await mkBuyer(A.orgId, "BY1");
  const buyA2 = await mkBuyer(A.orgId, "BY2");
  const buyB = await mkBuyer(B.orgId, "BYB");
  const mkInv = async (org: string, code: string) =>
    (await tx`insert into investors (organization_id, investor_code, investor_type, legal_name, legal_entity_type) values (${org}, ${code + tag}, 'lp_private', ${"Inv " + code}, 'individual') returning id`)[0].id as string;
  const invA = await mkInv(A.orgId, "IA");
  const invB = await mkInv(B.orgId, "IB");
  for (const id of [bkA, bkA2, bkB]) await tx`insert into checkins (booking_id) values (${id}) on conflict do nothing`;
  return { bkA, bkA2, bkB, tokA, tokA2, tokB, buyA1, buyA2, buyB, invA, invB };
});
const { bkA, bkA2, bkB, tokA, tokA2, tokB, buyA1, buyA2, buyB, invA, invB } = seeded;

const asBuyer = (b: { authId: string }) => { (globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = { id: b.authId, email: "buyer@example.test" }; };
const idRows = (subjectId: string) => sql`select * from identity_documents where subject_id = ${subjectId} order by created_at`;
const auditCount = async (action: string, entityId?: string) =>
  (await sql`select count(*)::int n from audit_events where action = ${action} ${entityId ? sql`and entity_id = ${entityId}` : sql``}`)[0].n as number;
const pathFor = (r: { path?: string }) => r.path as string;

// ══ 1. BUYER PORTAL ═══════════════════════════════════════════════════════
asBuyer(buyA1);
const badMime = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/gif", sizeBytes: 1000, meta: meta() });
check("1 gif refused", !badMime.ok);
const tooBig = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "application/pdf", sizeBytes: 11 * 1024 * 1024, meta: meta() });
check("1 >10MB refused", !tooBig.ok);
const expired = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/jpeg", sizeBytes: 1000, meta: meta({ expiryDate: dayStr(-3) }) });
check("1 expired document refused", !expired.ok && /expired/.test(expired.error));
const noCountry = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/jpeg", sizeBytes: 1000, meta: meta({ country: "" }) });
check("1 country required", !noCountry.ok);
const badType = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/jpeg", sizeBytes: 1000, meta: meta({ docType: "company_deed" }) });
check("1 company_deed not valid for ID slot", !badType.ok);
const badSlot = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 7, mimeType: "image/jpeg", sizeBytes: 1000, meta: meta() });
check("1 slot out of range refused", !badSlot.ok);

const submitNoDoc = await buyerKyc.submitBuyerKyc();
check("1 submit without an ID refused (storage configured)", !submitNoDoc.ok && /upload your passport/i.test(submitNoDoc.error), submitNoDoc.error ?? "");

const rq1 = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/jpeg", sizeBytes: 50_000, meta: meta() });
check("1 request ok -> private org/buyer path", rq1.ok && rq1.path.startsWith(`org/${A.orgId}/identity/buyer/${buyA1.id}/`), rq1.path);
const noPut = await buyerIdAct.completeBuyerIdentityUploadAction({ slot: 0, path: rq1.path, fileName: "p.jpg", mimeType: "image/jpeg", sizeBytes: 50_000, meta: meta() });
check("1 complete without the file in storage refused", !noPut.ok && /did not reach/.test(noPut.error));
put(rq1.path);
const forged = await buyerIdAct.completeBuyerIdentityUploadAction({ slot: 0, path: `org/${A.orgId}/identity/buyer/${buyA2.id}/${randomUUID()}.jpg`, fileName: "p.jpg", mimeType: "image/jpeg", sizeBytes: 5, meta: meta() });
check("1 path of another buyer refused", !forged.ok && /not recognised/.test(forged.error));
const traversal = await buyerIdAct.completeBuyerIdentityUploadAction({ slot: 0, path: `org/${A.orgId}/identity/buyer/${buyA1.id}/../x.jpg`, fileName: "p.jpg", mimeType: "image/jpeg", sizeBytes: 5, meta: meta() });
check("1 traversal path refused", !traversal.ok);
const c1 = await buyerIdAct.completeBuyerIdentityUploadAction({ slot: 0, path: rq1.path, fileName: "passport.jpg", mimeType: "image/jpeg", sizeBytes: 50_000, meta: meta() });
const r1 = (await idRows(buyA1.id)) as Array<Record<string, unknown>>;
check("1 complete ok -> uploaded, masked number only", c1.ok && r1.length === 1 && r1[0].status === "uploaded" && r1[0].number_masked === "•••• 7890" && r1[0].organization_id === A.orgId);
const c1b = await buyerIdAct.completeBuyerIdentityUploadAction({ slot: 0, path: rq1.path, fileName: "passport.jpg", mimeType: "image/jpeg", sizeBytes: 50_000, meta: meta() });
check("1 complete is idempotent (same path)", c1b.ok && (await idRows(buyA1.id)).length === 1);

// replacement purges the old object + row
const rq1b = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "application/pdf", sizeBytes: 9000, meta: meta({ docType: "ktp", country: "ID", expiryDate: "" }) });
put(rq1b.path);
const c1c = await buyerIdAct.completeBuyerIdentityUploadAction({ slot: 0, path: rq1b.path, fileName: "ktp.pdf", mimeType: "application/pdf", sizeBytes: 9000, meta: meta({ docType: "ktp", country: "ID", expiryDate: "" }) });
const r1b = (await idRows(buyA1.id)) as Array<Record<string, unknown>>;
check("1 replace purges the old row + object", c1c.ok && r1b.filter((r) => r.status === "purged").length === 1 && removed.includes(rq1.path) && !objects.has(rq1.path));
check("1 exactly one live row per slot", r1b.filter((r) => r.status !== "purged").length === 1);

const sub = await buyerKyc.submitBuyerKyc();
const bk1 = (await sql`select kyc_status from buyers where id = ${buyA1.id}`)[0];
const live1 = (await idRows(buyA1.id)).find((r: Record<string, unknown>) => r.status !== "purged") as Record<string, unknown>;
check("1 submit ok -> buyer submitted + doc submitted", sub.ok && bk1.kyc_status === "submitted" && live1.status === "submitted");
const lockedReq = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/jpeg", sizeBytes: 5, meta: meta() });
check("1 documents locked while under review", !lockedReq.ok);

// staff (org A)
loginAs(A);
const v1 = await staff.viewIdentityDocAction(live1.id as string);
check("1 staff view -> short-lived signed URL (60s)", v1.ok && /ttl=60/.test(v1.url) && v1.expiresInSeconds === 60);
check("1 view is audited (actor + subject, masked)", (await auditCount("identity_document.viewed", live1.id as string)) === 1);
loginAs(B);
const vX = await staff.viewIdentityDocAction(live1.id as string);
const rvX = await staff.reviewIdentityDocAction(live1.id as string, "verify");
const pgX = await staff.purgeIdentityDocAction(live1.id as string, "attack");
check("1 org B cannot view / review / purge org A's doc", !vX.ok && !rvX.ok && !pgX.ok);
check("1 failed cross-org view is not logged as a view", (await auditCount("identity_document.viewed", live1.id as string)) === 1);
loginAs(A);
const rjNoReason = await staff.reviewIdentityDocAction(live1.id as string, "reject", " ");
check("1 reject needs a reason", !rjNoReason.ok);
const rj = await staff.reviewIdentityDocAction(live1.id as string, "reject", "Photo is blurred");
const afterRj = (await sql`select status, review_reason, reviewed_by from identity_documents where id = ${live1.id as string}`)[0];
check("1 reject -> rejected w/ reason + reviewer; buyer rejected", rj.ok && afterRj.status === "rejected" && afterRj.review_reason === "Photo is blurred" && afterRj.reviewed_by === A.userId && (await sql`select kyc_status from buyers where id=${buyA1.id}`)[0].kyc_status === "rejected");
const rjAgain = await staff.reviewIdentityDocAction(live1.id as string, "verify");
check("1 cannot decide a non-submitted document", !rjAgain.ok);

// buyer re-uploads after rejection -> in_progress -> submit -> verify
asBuyer(buyA1);
const rq1c = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/png", sizeBytes: 7000, meta: meta({ expiryDate: dayStr(2000) }) });
put(rq1c.path);
await buyerIdAct.completeBuyerIdentityUploadAction({ slot: 0, path: rq1c.path, fileName: "p2.png", mimeType: "image/png", sizeBytes: 7000, meta: meta({ expiryDate: dayStr(2000) }) });
check("1 replacement after rejection re-opens buyer KYC", (await sql`select kyc_status from buyers where id=${buyA1.id}`)[0].kyc_status === "in_progress");
const sub2 = await buyerKyc.submitBuyerKyc();
loginAs(A);
const live1c = (await idRows(buyA1.id)).find((r: Record<string, unknown>) => r.status === "submitted") as Record<string, unknown>;
const vf = await staff.reviewIdentityDocAction(live1c.id as string, "verify");
const bkv = (await sql`select kyc_status, kyc_completed_at from buyers where id=${buyA1.id}`)[0];
check("1 verify -> doc verified + buyer verified w/ completed_at", sub2.ok && vf.ok && bkv.kyc_status === "verified" && bkv.kyc_completed_at != null);
asBuyer(buyA1);
const lockedVerified = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/jpeg", sizeBytes: 5, meta: meta() });
check("1 verified buyer cannot replace", !lockedVerified.ok);

// buyer A2 attacks buyer A1 / org B
asBuyer(buyA2);
const a2view = await coreMod.listIdentityDocs(db, A.orgId, "buyer", buyA2.id);
check("1 buyer A2 has no docs (cannot see A1's)", a2view.length === 0);
const a2Forge = await buyerIdAct.completeBuyerIdentityUploadAction({ slot: 0, path: rq1c.path, fileName: "x.png", mimeType: "image/png", sizeBytes: 7000, meta: meta() });
check("1 buyer A2 cannot claim A1's file path", !a2Forge.ok);
asBuyer(buyB);
const bReq = await buyerIdAct.requestBuyerIdentityUploadAction({ slot: 0, mimeType: "image/jpeg", sizeBytes: 5000, meta: meta() });
check("1 org B buyer path is org B's", bReq.ok && bReq.path.startsWith(`org/${B.orgId}/identity/buyer/${buyB.id}/`));
const crossSubj = await coreMod.requestIdentityUploadCore(db, { organizationId: B.orgId, subjectType: "buyer", subjectId: buyA1.id, slot: 0, mimeType: "image/jpeg", sizeBytes: 5, meta: meta() });
check("1 org B cannot upload for org A's buyer id", !crossSubj.ok);

// ══ 2. INVESTOR (reuses the investor KYC review states) ═══════════════════
const actorInv = { userId: null, ipAddress: "203.0.113.7", userAgent: "t" };
const stageInv = (kind: string, ident?: Record<string, unknown>) => {
  const path = `org/${A.orgId}/investor_kyc/${invA}/${randomUUID()}.pdf`;
  put(path);
  return invKycCore.stageKycDocumentCore(db, { organizationId: A.orgId, investorId: invA, docKind: kind, path, fileName: `${kind}.pdf`, mimeType: "application/pdf", sizeBytes: 1000, uploadedBy: null, ...(ident ? { identity: ident } : {}) });
};
const badIdent = await stageInv("id_document", meta({ country: "" }));
check("2 investor ID without country refused", !badIdent.ok);
const s1 = await stageInv("id_document", meta());
const s1b = await stageInv("id_document", meta({ docType: "ktp", country: "ID", expiryDate: "" }));
const s2 = await stageInv("proof_of_address");
const invRows = (await idRows(invA)) as Array<Record<string, unknown>>;
check("2 investor ID staged -> identity row, replacement purged old", s1.ok && s1b.ok && s2.ok && invRows.filter((r) => r.status === "uploaded").length === 1 && invRows.filter((r) => r.status === "purged").length === 1);
check("2 proof_of_address is not an identity doc", invRows.length === 2);
const subI = await invKycCore.submitKycCore(db, { organizationId: A.orgId, investorId: invA, actor: actorInv });
check("2 investor submit -> identity doc submitted", subI.ok && (await idRows(invA)).filter((r: Record<string, unknown>) => r.status === "submitted").length === 1);
loginAs(A);
const liveInv = (await idRows(invA)).find((r: Record<string, unknown>) => r.status === "submitted") as Record<string, unknown>;
const invRevViaDoc = await staff.reviewIdentityDocAction(liveInv.id as string, "verify");
check("2 investor doc cannot be decided via the doc action (use KYC review)", !invRevViaDoc.ok && /investor KYC/i.test(invRevViaDoc.error));
const invView = await staff.viewIdentityDocAction(liveInv.id as string);
check("2 staff can view investor ID (audited)", invView.ok && (await auditCount("identity_document.viewed", liveInv.id as string)) === 1);
const rejI = await invKycCore.reviewKycCore(db, { organizationId: A.orgId, investorId: invA, decision: "reject", reason: "Name does not match", actor: { userId: A.userId } });
const afterRejI = (await sql`select status, review_reason from identity_documents where id=${liveInv.id as string}`)[0];
check("2 KYC reject mirrored onto identity doc", rejI.ok && afterRejI.status === "rejected" && afterRejI.review_reason === "Name does not match");
await stageInv("id_document", meta());
await stageInv("proof_of_address");
await invKycCore.submitKycCore(db, { organizationId: A.orgId, investorId: invA, actor: actorInv });
const appI = await invKycCore.reviewKycCore(db, { organizationId: A.orgId, investorId: invA, decision: "approve", actor: { userId: A.userId } });
const liveInv2 = (await idRows(invA)).filter((r: Record<string, unknown>) => r.status !== "purged") as Array<Record<string, unknown>>;
check("2 KYC approve mirrored (verified)", appI.ok && liveInv2.length === 1 && liveInv2[0].status === "verified");
loginAs(B);
const invX = await staff.viewIdentityDocAction(liveInv2[0].id as string);
check("2 org B cannot view org A's investor ID", !invX.ok);
const invCross = await coreMod.requestIdentityUploadCore(db, { organizationId: B.orgId, subjectType: "investor", subjectId: invA, slot: 0, mimeType: "image/jpeg", sizeBytes: 5, meta: meta() });
check("2 org B cannot upload for org A's investor", !invCross.ok);

// ══ 3. GUEST (online check-in, per adult) ═════════════════════════════════
const gReq = (token: string, slot: number, m = meta()) => guestIdAct.requestGuestIdentityUploadAction({ token, slot, mimeType: "image/jpeg", sizeBytes: 30_000, meta: m });
const gDone = (token: string, slot: number, path: string, m = meta()) => guestIdAct.completeGuestIdentityUploadAction({ token, slot, path, fileName: "pp.jpg", mimeType: "image/jpeg", sizeBytes: 30_000, meta: m });
const g0 = await gReq(tokA, 0);
check("3 guest request -> private booking path", g0.ok && g0.path.startsWith(`org/${A.orgId}/identity/guest/${bkA}/`), g0.path);
const gSlot2 = await gReq(tokA, 2);
check("3 slot beyond the adult count refused (2 adults)", !gSlot2.ok);
const gBadTok = await gReq("not-a-real-token-not-a-real-token", 0);
check("3 unknown token refused", !gBadTok.ok);
const gBadType = await gReq(tokA, 0, meta({ docType: "driver_licence" }));
check("3 guest cannot pick driver licence", !gBadType.ok);
put(g0.path);
const g0c = await gDone(tokA, 0, g0.path);
const g1 = await gReq(tokA, 1);
put(g1.path);
const g1c = await gDone(tokA, 1, g1.path, meta({ country: "NZ" }));
const gRows = (await idRows(bkA)) as Array<Record<string, unknown>>;
check("3 two adults uploaded -> two submitted rows", g0c.ok && g1c.ok && gRows.length === 2 && gRows.every((r) => r.status === "submitted"));
check("3 passport_uploaded synced on the check-in", (await sql`select passport_uploaded from checkins where booking_id=${bkA}`)[0].passport_uploaded === true);

// cross-booking attacks
const crossPath = await gDone(tokB, 0, g0.path);
check("3 guest of booking B cannot complete with booking A's path", !crossPath.ok && /not recognised/.test(crossPath.error));
const bOwn = await gReq(tokB, 0);
check("3 guest B gets a path in org B / booking B", bOwn.ok && bOwn.path.startsWith(`org/${B.orgId}/identity/guest/${bkB}/`));
check("3 booking B has no docs from A's uploads", (await idRows(bkB)).length === 0);
const crossList = await coreMod.listIdentityDocs(db, B.orgId, "guest", bkA);
check("3 org B list of booking A's docs is empty", crossList.length === 0);
const ready = await coreMod.guestIdReadinessForBookings(db, A.orgId, [bkA, bkB]);
check("3 readiness is org-scoped (foreign booking absent)", ready[bkA].level === "uploaded" && ready[bkA].uploaded === 2 && ready[bkB] === undefined);

// check-in submit derives passportUploaded server-side (client flag ignored)
await sql`update checkins set passport_uploaded = false where booking_id = ${bkA}`;
const sc = await guestAct.submitStayCheckinAction({ token: tokA, guestCount: 2, passportUploaded: false });
check("3 check-in submit derives passportUploaded from the docs on file", sc.ok && (await sql`select passport_uploaded from checkins where booking_id=${bkA}`)[0].passport_uploaded === true);
const sc2 = await guestAct.submitStayCheckinAction({ token: tokA2, guestCount: 1, passportUploaded: true });
check("3 client claim 'passport uploaded' is ignored without a doc", sc2.ok && (await sql`select passport_uploaded from checkins where booking_id=${bkA2}`)[0].passport_uploaded === false);

// staff verify one adult; readiness; guest cannot overwrite a verified ID
loginAs(A);
const gRowA0 = gRows.find((r) => r.slot === 0) as Record<string, unknown>;
const gv = await staff.reviewIdentityDocAction(gRowA0.id as string, "verify");
const ready2 = (await coreMod.guestIdReadinessForBookings(db, A.orgId, [bkA]))[bkA];
check("3 staff verify -> readiness shows 1/2 verified", gv.ok && ready2.verified === 1 && /1 verified/.test(ready2.label), ready2.label);
const overwrite = await gReq(tokA, 0);
check("3 guest cannot replace a verified ID", !overwrite.ok);
const g1r = await gReq(tokA, 1);
put(g1r.path);
const before = removed.length;
await gDone(tokA, 1, g1r.path, meta({ country: "GB" }));
check("3 guest may replace an unverified ID (old file deleted)", removed.length === before + 1);
const gv0 = await staff.reviewIdentityDocAction(gRowA0.id as string, "reject", "x");
check("3 a verified doc cannot be re-decided", !gv0.ok);

// guest-flow audit: uploads logged, number never in audit
const auditText = (await sql`select coalesce(string_agg(metadata::text, ' '), '') t from audit_events where action like 'identity_document.%' or action = 'identity_retention.updated'`)[0].t as string;
check("3 full document number never appears in audit metadata", !auditText.includes("N1234567890") && auditText.includes("7890"));
check("3 uploads are audited", (await auditCount("identity_document.uploaded")) >= 6);
const cols = (await sql`select column_name from information_schema.columns where table_name='identity_documents'`).map((r) => r.column_name as string);
check("3 no full-number column exists", !cols.some((c) => /^(document_)?number$/.test(c)) && cols.includes("number_masked"));

// ══ 4. RETENTION ══════════════════════════════════════════════════════════
// bkA checked out 97 days ago (> 30), bkA2 2 days ago, buyers/investor keep (no window).
// org B guest doc (checkout 97 days ago) must be purged only by org B's own run
put(bOwn.path);
await gDone(tokB, 0, bOwn.path);
const g2 = await gReq(tokA2, 0);
put(g2.path);
await gDone(tokA2, 0, g2.path);
// make one buyer doc expired-by-date to exercise the expiry sweep
await sql`update identity_documents set expiry_date = ${dayStr(-1)} where subject_type='buyer' and subject_id=${buyA1.id} and status='verified'`;
const livePre = (await sql`select count(*)::int n from identity_documents where organization_id=${A.orgId} and status <> 'purged'`)[0].n as number;

configured = false;
const dry = await coreMod.runIdentityRetentionForOrg(db, A.orgId);
const afterDry = (await sql`select count(*)::int n from identity_documents where organization_id=${A.orgId} and status <> 'purged'`)[0].n as number;
check("4 dry run (storage not configured): reports due, changes nothing", dry.dryRun && dry.scanned === 2 && dry.purged === 0 && afterDry === livePre, JSON.stringify(dry));
configured = true;

const policy = await coreMod.getRetentionPolicy(db, A.orgId);
check("4 default policy: guests 30d, buyers/investors keep", policy.guestDays === 30 && policy.buyerDays === null && policy.investorDays === null);
const run1 = await coreMod.runIdentityRetentionForOrg(db, A.orgId);
const guestA = (await idRows(bkA)) as Array<Record<string, unknown>>;
const guestA2 = (await idRows(bkA2)) as Array<Record<string, unknown>>;
check("4 purge: 97-day-old checkout guest docs deleted + marked purged", run1.purged === 2 && guestA.filter((r) => r.status !== "purged").length === 0 && guestA.filter((r) => r.purge_reason === "retention").length === 2);
check("4 purge removed the storage objects", guestA.every((r) => !objects.has(r.storage_path as string)));
check("4 recent-checkout guest doc kept", guestA2.length === 1 && guestA2[0].status === "submitted" && objects.has(guestA2[0].storage_path as string));
const buyerAfter = (await sql`select status from identity_documents where subject_id=${buyA1.id} and status <> 'purged'`)[0];
check("4 buyer/investor IDs kept until closure; past-expiry verified doc marked expired", buyerAfter.status === "expired" && run1.markedExpired >= 1, JSON.stringify(run1));
check("4 purge is audited per document (system actor)", (await auditCount("identity_document.purged")) >= 2);
const run2 = await coreMod.runIdentityRetentionForOrg(db, A.orgId);
check("4 idempotent re-run: nothing more to do", run2.purged === 0 && run2.scanned === 0 && run2.failed === 0, JSON.stringify(run2));
check("4 org A run left org B's doc alone", (await idRows(bkB)).filter((r: Record<string, unknown>) => r.status !== "purged").length === 1);
const runB = await coreMod.runIdentityRetentionForOrg(db, B.orgId);
check("4 org B's own run purges org B's doc (and only that)", runB.purged === 1 && (await idRows(bkB)).filter((r: Record<string, unknown>) => r.status !== "purged").length === 0);

// opt-in window for buyers (org A)
loginAs(A);
const fdPolicy = new FormData();
fdPolicy.set("guestDays", "30"); fdPolicy.set("buyerDays", "1"); fdPolicy.set("investorDays", "");
const sp = await staff.saveIdentityRetentionAction(null, fdPolicy);
await sql`update identity_documents set reviewed_at = now() - interval '5 days' where subject_type='buyer' and subject_id=${buyA1.id} and status <> 'purged'`;
const run3 = await coreMod.runIdentityRetentionForOrg(db, A.orgId);
check("4 buyer window set -> buyer ID purged after N days", sp.ok && run3.purged === 1);
const badPolicy = new FormData();
badPolicy.set("guestDays", "0"); badPolicy.set("buyerDays", ""); badPolicy.set("investorDays", "");
check("4 invalid retention refused", !(await staff.saveIdentityRetentionAction(null, badPolicy)).ok);
loginAs(B);
const fdB = new FormData(); fdB.set("guestDays", "7"); fdB.set("buyerDays", ""); fdB.set("investorDays", "");
await staff.saveIdentityRetentionAction(null, fdB);
check("4 retention settings are per org", (await coreMod.getRetentionPolicy(db, A.orgId)).buyerDays === 1 && (await coreMod.getRetentionPolicy(db, B.orgId)).guestDays === 7);

// job dispatch (registered in KNOWN_JOBS/switch) runs per org, idempotent
const jr = await jobs.executeJob("identity_docs_retention", "manual", null);
check("4 job dispatches via executeJob and succeeds", jr.outcome.status === "success", jr.outcome.summary);
const jr2 = await jobs.executeJob("identity_docs_retention", "manual", null);
check("4 job re-run purges nothing new", jr2.outcome.status === "success" && Number(jr2.outcome.metrics.purged ?? 0) === 0, jr2.outcome.summary);

// manual purge (staff) — account closure path
loginAs(A);
const liveBuyerB = await coreMod.listIdentityDocs(db, B.orgId, "buyer", buyB.id);
check("4 org B buyer has no stray docs", liveBuyerB.length === 0);
const mp = await staff.purgeIdentityDocAction(guestA2[0].id as string, "guest asked for deletion");
check("4 staff manual purge deletes object + marks purged + audited", mp.ok && !objects.has(guestA2[0].storage_path as string) && (await sql`select status from identity_documents where id=${guestA2[0].id as string}`)[0].status === "purged");
const mpAgain = await staff.purgeIdentityDocAction(guestA2[0].id as string, "again");
check("4 purged doc is gone for staff (not found, no view)", !mpAgain.ok && !(await staff.viewIdentityDocAction(guestA2[0].id as string)).ok);

await done();

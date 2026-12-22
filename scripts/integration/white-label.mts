// White-label branding on a THROWAWAY local Postgres (after drizzle/0242_org_branding.sql):
// branding reads are scoped to the viewer's own org (investor / guest-token / buyer paths),
// org B never sees org A's branding, settings writes are role-gated (super_admin/director only)
// and org comes from the session (client-supplied org ignored), outgoing emails carry the
// SENDING org's name/footer only, and light accents are auto-darkened to AA.
// Run: see scripts/integration header in other files (env -i ... tsx --conditions=react-server ...).
import { createHash } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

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

done();

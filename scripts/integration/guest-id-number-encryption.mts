// Guest document numbers read from desk ID scans: stored encrypted, sealed by the
// nightly job when they were written before 0260, deleted by the retention window.
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/<db> \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs scripts/integration/guest-id-number-encryption.mts
Object.assign(process.env, {
  AI_DRY_RUN: "0",
  ANTHROPIC_API_KEY: "placeholder-placeholder",
  NEXT_PUBLIC_SUPABASE_URL: "http://supabase.test",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "placeholder-placeholder",
  SUPABASE_SERVICE_ROLE_KEY: "placeholder-placeholder",
  SECURITY_ENCRYPTION_SECRET: "test-secret-test-secret-test-secret-1234",
});

// What the scan reader "sees"; storage says yes to everything.
const NUMBER = "X 1234567";
let answer = "";
globalThis.fetch = (async (url: string | URL | Request) => {
  const u = String(url instanceof Request ? url.url : url);
  if (u.includes("api.anthropic.com")) return Response.json({ content: [{ type: "text", text: answer }], model: "stub" });
  if (u.startsWith("http://supabase.test/storage/")) return Response.json(u.endsWith("/bucket") ? [] : { name: "documents", Key: "k", Id: "i" });
  throw new Error(`network disabled in test: ${u}`);
}) as typeof fetch;

const { sql, tag, check, done, makeOrg, loginAs } = await import("./_harness/world.mts");
const { captureGuestIdAction } = await import("../../src/features/checkins/id-capture-actions");
const { getGuestIdMap } = await import("../../src/features/checkins/queries");
const { openDocumentNumber } = await import("../../src/features/checkins/document-number");
const tax = await import("../../src/features/stay-tax/actions");
const { registrationOfBooking } = await import("../../src/features/stay-tax/stay-tax");
const { runIdentityRetentionForOrg } = await import("../../src/lib/identity-docs/core");
const { executeJob } = await import("../../src/features/jobs/execute");
const { getDb } = await import("../../src/lib/db/client");

const A = await makeOrg("GID", "management");
const B = await makeOrg("GIDB", "management");
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
async function booking(org: string, code: string, from: string, to: string) {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${code + tag}, 'P', 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, slug, unit_code, name, asset_type_id) values (${p.id}, ${code + tag}, ${code + tag}, 'V', (select id from asset_types limit 1)) returning id`;
  const [b] = await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, adults, children, currency, gross_amount)
    values (${org}, ${v.id}, ${code + tag}, 'confirmed', ${from}, ${to}, 5, 1, 0, 'IDR', 100) returning id`;
  return b.id as string;
}
const row = async (bookingId: string) => (await sql`select * from guest_id_documents where booking_id = ${bookingId}`)[0];
const leaks = async () => (await sql`select count(*)::int as n from guest_id_documents d join bookings b on b.id = d.booking_id where b.organization_id in (${A.orgId}, ${B.orgId}) and d::text ~ '1234567'`)[0].n as number;
const scan = (bookingId: string) => {
  const f = new FormData();
  f.set("bookingId", bookingId);
  f.set("file", new File([new Uint8Array([1, 2, 3])], "p.jpg", { type: "image/jpeg" }));
  return captureGuestIdAction(null, f);
};

// ── a new scan ──
loginAs(A);
const now = await booking(A.orgId, "GN", day(-1), day(4));
answer = JSON.stringify({ name: "Ann Guest", nationality: "AUS", documentNumber: NUMBER, expiresAt: "2035-01-01", confidence: 0.95 });
const res = await scan(now);
check("scan is saved", res.ok && res.needsReview === false, res.error ?? "");
let r = await row(now);
check("number is encrypted, last four apart", r.document_number === null && !!r.document_number_encrypted && r.document_number_last4 === "4567");
check("the full number is nowhere in the row", (await leaks()) === 0);
check("the rest of the scan is kept", r.full_name === "Ann Guest" && r.expires_at === "2035-01-01" && r.raw.nationality === "AUS");
check("it decrypts to the same number", openDocumentNumber({ documentNumber: null, documentNumberEncrypted: r.document_number_encrypted }) === "X1234567");
check("the arrivals page gets no number", !JSON.stringify(await getGuestIdMap([now])).includes("4567"));

// ── the registration form reuses it ──
check("registration on", (await tax.setStayTaxSwitchAction({ on: true, confirmed: true, name: "Adviser", date: "2026-01-01" })).ok);
check("the form shows the last four", (await registrationOfBooking(A.orgId, now))?.scan?.numberLast4 === "4567");
const reg = { bookingId: now, isPrimary: true, fullName: "Ann Guest", useScannedNumber: true };
check("the scanned number is reused", (await tax.saveGuestRegistrationAction(reg)).ok);
const [g] = await sql`select id_last4, id_number_encrypted from booking_guests where booking_id = ${now}`;
check("and stored encrypted there too", g.id_last4 === "4567" && !!g.id_number_encrypted);

// ── an answer that is not JSON leaves no copy of itself ──
answer = `Number ${NUMBER.replace(" ", "")}`;
const unread = await booking(A.orgId, "GU", day(-1), day(4));
check("unreadable answer goes to review", (await scan(unread)).needsReview === true && (await row(unread)).raw.error === "parse_failed" && (await leaks()) === 0);

// ── rows from before 0260 ──
const legacy = await booking(A.orgId, "GL", day(-1), day(4));
const foreign = await booking(B.orgId, "GF", day(-1), day(4));
const quoted = await booking(A.orgId, "GQ", day(-1), day(4));
const past = await booking(A.orgId, "GP", day(-60), day(-55));
const oldRow = (id: string) => sql`insert into guest_id_documents (booking_id, full_name, document_number, raw) values (${id}, 'Old', ${NUMBER}, ${sql.json({ name: "Old", documentNumber: NUMBER })})`;
await oldRow(legacy);
await oldRow(foreign);
await oldRow(past);
await sql`insert into guest_id_documents (booking_id, raw) values (${quoted}, ${sql.json({ error: `Unexpected token 'N', "Number X1234567" is not valid JSON` })})`;
check("an old number can still be reused before the job runs", (await registrationOfBooking(A.orgId, legacy))?.scan?.numberLast4 === "4567" && (await tax.saveGuestRegistrationAction({ ...reg, bookingId: legacy })).ok);

// As cron runs it: nobody signed in, every active company.
(globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = undefined;
const job = await executeJob("identity_docs_retention", "manual", null);
r = await row(legacy);
check("the nightly job encrypts it", r.document_number === null && r.document_number_last4 === "4567" && openDocumentNumber({ documentNumber: null, documentNumberEncrypted: r.document_number_encrypted }) === "X1234567", job.outcome?.summary ?? "");
check("and drops the copy in raw", r.raw.name === "Old" && !("documentNumber" in r.raw));
check("and the piece quoted in an old error", (await row(quoted)).raw.error === "parse_failed");
check("for every company", (await row(foreign)).document_number === null);
check("no readable number is left", (await leaks()) === 0);
r = await row(past);
check("a number past the window is deleted, not encrypted", r.document_number === null && r.document_number_encrypted === null && r.document_number_last4 === null && r.raw === null && r.full_name === "Old");
const before = (await row(legacy)).document_number_encrypted;
await executeJob("identity_docs_retention", "manual", null);
check("a second run changes nothing", (await row(legacy)).document_number_encrypted === before);

// ── retention of an encrypted number ──
const nothing = { configured: false, remove: async () => ({ ok: true }) } as never;
await runIdentityRetentionForOrg(getDb()!, A.orgId, new Date(Date.now() + 20 * 86400000), nothing);
check("kept inside the window", !!(await row(now)).document_number_encrypted);
await runIdentityRetentionForOrg(getDb()!, A.orgId, new Date(Date.now() + 60 * 86400000), nothing);
r = await row(now);
check("deleted after it", r.document_number_encrypted === null && r.document_number_last4 === null && r.full_name === "Ann Guest");
check("deletion is audited without numbers", (await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and action = 'guest_id_number.purged'`)[0].n >= 2 && (await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and audit_events::text ~ '1234567'`)[0].n === 0);

// ── the photos taken at the desk ──
const gone: string[] = [];
let refuse = false;
const store = { configured: true, remove: async (paths: string[], bucket?: string) => { if (refuse) return { ok: false }; gone.push(...paths.map((p) => `${bucket}/${p}`)); return { ok: true }; } } as never;
const doc = async (org: string, bookingId: string, type: string) =>
  (await sql`insert into documents (organization_id, title, document_type, entity_type, entity_id, storage_bucket, storage_path) values (${org}, 'T', ${type}, 'booking', ${bookingId}, 'arconique-documents', ${`${type}-${bookingId}`}) returning id`)[0].id as string;
const left = async (id: string) => (await sql`select count(*)::int as n from documents where id = ${id}`)[0].n === 1;
const pastB = await booking(B.orgId, "GPB", day(-60), day(-55));
const due = await doc(A.orgId, past, "id_document");
await sql`update guest_id_documents set document_id = ${due} where booking_id = ${past}`;
const contract = await doc(A.orgId, past, "contract");
const theirs = await doc(B.orgId, pastB, "id_document");
const recent = (await row(now)).document_id as string;
const dry = await runIdentityRetentionForOrg(getDb()!, A.orgId, new Date(), nothing);
check("photo: without storage nothing is deleted", dry.scanned === 1 && dry.purged === 0 && (await left(due)));
refuse = true;
const bad = await runIdentityRetentionForOrg(getDb()!, A.orgId, new Date(), store);
check("photo: a failed deletion keeps the record and is reported", bad.failed === 1 && (await left(due)));
refuse = false;
const good = await runIdentityRetentionForOrg(getDb()!, A.orgId, new Date(), store);
check("photo: deleted after the window, file and record", good.purged === 1 && gone.join() === `arconique-documents/id_document-${past}` && !(await left(due)));
check("photo: the scan's row stays, without a link", (await row(past)).document_id === null && (await row(past)).full_name === "Old");
check("photo: a stay inside the window keeps it", !!recent && (await left(recent)));
check("photo: other booking documents and other companies are untouched", (await left(contract)) && (await left(theirs)));
check("photo: deletion is audited", (await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and action = 'guest_id_scan.purged'`)[0].n === 1);
await done();

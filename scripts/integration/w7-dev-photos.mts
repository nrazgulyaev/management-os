// W7: Dev OS photo destinations — signed upload + register, idempotent on client_upload_id,
// site-report target, project photo inbox (+ attach to report / punch item / discard), org B attacks org A.
// Needs drizzle/0222 applied. Env: NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY dummies (storage HTTP stubbed).
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

let objectsExist = false;
let signCalls = 0;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (u.includes("/object/upload/sign/")) {
    signCalls++;
    const path = u.split("/object/upload/sign/")[1];
    return new Response(JSON.stringify({ url: `/object/upload/sign/${path}?token=tok${signCalls}` }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (u.includes("/object/list/")) {
    const body = JSON.parse(String(init?.body ?? "{}")) as { prefix?: string; search?: string };
    return new Response(JSON.stringify(objectsExist ? [{ name: body.search }] : []), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (u.includes("/object/sign/")) return new Response(JSON.stringify({ signedURL: "/x?token=t" }), { status: 200, headers: { "content-type": "application/json" } });
  if (init?.method === "DELETE" || u.includes("/object/dev-os-site-photos")) return new Response("[]", { status: 200 });
  throw new Error(`network disabled in test: ${u}`);
}) as typeof fetch;

const A = await makeOrg("PhA", "developer");
const B = await makeOrg("PhB", "developer");

const seed = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mk = async (org: string, n: string) => {
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"pp" + n + tag}, ${"Proj " + n}, 'Bali') returning id`;
    const [p2] = await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"pq" + n + tag}, ${"Proj2 " + n}, 'Bali') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p.id}, ${"pv" + n + tag}, ${"U" + n}, ${"Villa " + n}, ${randomUUID()}, 'ready') returning id`;
    const [v2] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status) values (${p2.id}, ${"pw" + n + tag}, ${"W" + n}, ${"Villa2 " + n}, ${randomUUID()}, 'ready') returning id`;
    const rep = async (status: string, day: number, proj = p.id) =>
      (await tx`insert into site_reports (organization_id, project_id, report_date, status) values (${org}, ${proj}, ${"2026-12-" + String(day).padStart(2, "0")}, ${status}) returning id`)[0].id as string;
    const draft = await rep("draft", 10);
    const draft2 = await rep("draft", 11);
    const reviewed = await rep("reviewed", 12);
    const otherProjReport = await rep("draft", 13, p2.id);
    const [pi] = await tx`insert into punch_items (organization_id, project_id, code, description) values (${org}, ${p.id}, ${"PI-" + n + tag}, 'Crack in wall') returning id`;
    const [pi2] = await tx`insert into punch_items (organization_id, project_id, code, description) values (${org}, ${p2.id}, ${"PJ-" + n + tag}, 'Other project snag') returning id`;
    return { p: p.id as string, p2: p2.id as string, v: v.id as string, v2: v2.id as string, draft, draft2, reviewed, otherProjReport, pi: pi.id as string, pi2: pi2.id as string };
  };
  return { a: await mk(A.orgId, "A"), b: await mk(B.orgId, "B") };
});
const { a, b } = seed;

const m = await import("../../src/lib/development/server/photos/photo-actions");
const q = await import("../../src/lib/development/server/photos/photo-queries");
const base = { fileName: "x.jpg", mimeType: "image/jpeg", sizeBytes: 1234 };
type R = { ok?: boolean; error?: string; uploadId?: string; alreadyUploaded?: boolean; signedUrl?: string; photoId?: string | null };
const res = (r: { result?: unknown; error?: string }) => (r.error ? { ok: false, error: "THROWN: " + r.error } : (r.result ?? {})) as R;
const count = async (t: string, where = sql`true`) => Number((await sql`select count(*)::int c from ${sql(t)} where ${where}`)[0].c);

// ---------- inbox upload: request -> (object missing) -> register -> idempotent ----------
loginAs(A);
const c1 = randomUUID();
let r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: c1, target: "inbox", projectId: a.p, villaId: a.v, location: "Pool deck", caption: "Cracked tile" })));
check("inbox request ok + signed url", r.ok === true && !!r.signedUrl && !!r.uploadId, JSON.stringify(r));
const up1 = r.uploadId!;
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: c1, target: "inbox", projectId: a.p })));
check("retry of same client id reuses the row (resigned, pending)", r.ok === true && r.uploadId === up1 && !!r.signedUrl, JSON.stringify(r));
check("only one row for the client id", (await count("dev_photo_uploads", sql`client_upload_id = ${c1}`)) === 1);
r = res(await act(() => m.registerDevPhotoUploadAction({ uploadId: up1 })));
check("register refuses when the object never reached storage", r.ok === false && /storage/i.test(r.error ?? ""), JSON.stringify(r));
check("row stays pending", (await sql`select upload_status from dev_photo_uploads where id = ${up1}`)[0].upload_status === "pending");
objectsExist = true;
const regs = await Promise.all([m.registerDevPhotoUploadAction({ uploadId: up1 }), m.registerDevPhotoUploadAction({ uploadId: up1 })].map((p) => act(() => p)));
check("concurrent registers both succeed", regs.every((x) => res(x).ok === true), JSON.stringify(regs));
check("exactly one document", (await count("documents", sql`entity_type = 'dev_photo_inbox' and entity_id = ${up1}`)) === 1);
check("inbox row uploaded + open, no site_report_photos", (await sql`select upload_status, inbox_status, document_id from dev_photo_uploads where id = ${up1}`).every((x) => x.upload_status === "uploaded" && x.inbox_status === "open" && x.document_id) && (await count("site_report_photos", sql`organization_id = ${A.orgId}`)) === 0);
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: c1, target: "inbox", projectId: a.p })));
check("request after upload reports alreadyUploaded (no new row)", r.ok === true && r.alreadyUploaded === true, JSON.stringify(r));
r = res(await act(() => m.registerDevPhotoUploadAction({ uploadId: up1 })));
check("register again is a no-op ok", r.ok === true && (await count("documents", sql`entity_type = 'dev_photo_inbox' and entity_id = ${up1}`)) === 1);

// ---------- site report target ----------
const c2 = randomUUID();
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: c2, target: "site_report", siteReportId: a.draft, caption: "Rebar", gpsLat: -8.65, gpsLng: 115.13 })));
check("site-report request ok", r.ok === true, JSON.stringify(r));
const up2 = r.uploadId!;
const [path2] = await sql`select storage_path from dev_photo_uploads where id = ${up2}`;
check("report photo path is slug/report-date/...", /\/2026-12-10\//.test(path2.storage_path), path2.storage_path);
r = res(await act(() => m.registerDevPhotoUploadAction({ uploadId: up2 })));
check("site-report register creates the site_report_photos row", r.ok === true && !!r.photoId, JSON.stringify(r));
await act(() => m.registerDevPhotoUploadAction({ uploadId: up2 }));
const srp = await sql`select caption, gps_lat, uploaded_by, organization_id from site_report_photos where site_report_id = ${a.draft}`;
check("exactly one site_report_photos row with caption/gps/uploader/org", srp.length === 1 && srp[0].caption === "Rebar" && Number(srp[0].gps_lat) === -8.65 && srp[0].uploaded_by === A.userId && srp[0].organization_id === A.orgId, JSON.stringify(srp));

// ---------- guards ----------
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: randomUUID(), target: "site_report", siteReportId: a.reviewed })));
check("reviewed report rejects new photos", r.ok === false && /reviewed/.test(r.error ?? ""), JSON.stringify(r));
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: randomUUID(), target: "inbox", projectId: a.p, villaId: a.v2 })));
check("unit from another project rejected", r.ok === false, JSON.stringify(r));
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: randomUUID(), target: "inbox", projectId: a.p, mimeType: "application/pdf" })));
check("non-image rejected", r.ok === false && /Unsupported/.test(r.error ?? ""));
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: randomUUID(), target: "inbox", projectId: a.p, sizeBytes: 11 * 1024 * 1024 })));
check("oversize rejected", r.ok === false && /large/.test(r.error ?? ""));
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: "nope", target: "inbox", projectId: a.p } as never)));
check("bad client id rejected", r.ok === false);

// report closed between request and register -> parked in the inbox, not lost
const c3 = randomUUID();
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: c3, target: "site_report", siteReportId: a.draft2 })));
await sql`update site_reports set status = 'reviewed' where id = ${a.draft2}`;
r = res(await act(() => m.registerDevPhotoUploadAction({ uploadId: r.uploadId! })));
const [parked] = await sql`select target_kind, inbox_status, site_report_id from dev_photo_uploads where client_upload_id = ${c3}`;
check("photo for a report closed mid-flight is parked in the inbox", r.ok === true && parked.target_kind === "inbox" && parked.inbox_status === "open" && parked.site_report_id === null && (await count("site_report_photos", sql`site_report_id = ${a.draft2}`)) === 0, JSON.stringify(parked));
await sql`update site_reports set status = 'draft' where id = ${a.draft2}`;

// ---------- inbox triage ----------
const inbox = await q.listInboxPhotos(A.orgId);
check("inbox lists A's open uploaded photos (2) with unit/location", inbox.length === 2 && inbox.some((x) => x.unitName === "UA" && x.location === "Pool deck"), JSON.stringify(inbox.map((x) => x.id)));
r = res(await act(() => m.attachInboxPhotoToSiteReportAction({ id: up1, siteReportId: a.otherProjReport })));
check("attach to a report of another project rejected", r.ok === false && /different project/.test(r.error ?? ""), JSON.stringify(r));
r = res(await act(() => m.attachInboxPhotoToSiteReportAction({ id: up1, siteReportId: a.reviewed })));
check("attach to a reviewed report rejected", r.ok === false);
r = res(await act(() => m.attachInboxPhotoToSiteReportAction({ id: up1, siteReportId: a.draft2 })));
check("attach inbox photo -> site report", r.ok === true && (await count("site_report_photos", sql`site_report_id = ${a.draft2}`)) === 1, JSON.stringify(r));
r = res(await act(() => m.attachInboxPhotoToSiteReportAction({ id: up1, siteReportId: a.draft })));
check("cannot file the same photo twice", r.ok === false);
const upParked = (await sql`select id from dev_photo_uploads where client_upload_id = ${c3}`)[0].id as string;
r = res(await act(() => m.attachInboxPhotoToPunchItemAction({ id: upParked, punchItemId: a.pi2 })));
check("attach to punch item of another project rejected", r.ok === false && /different project/.test(r.error ?? ""), JSON.stringify(r));
r = res(await act(() => m.attachInboxPhotoToPunchItemAction({ id: upParked, punchItemId: a.pi, kind: "before" })));
check("attach inbox photo -> punch item", r.ok === true && (await count("punch_item_photos", sql`punch_item_id = ${a.pi}`)) === 1, JSON.stringify(r));
r = res(await act(() => m.discardInboxPhotoAction({ id: upParked })));
check("cannot discard an already-filed photo", r.ok === false);
const c4 = randomUUID();
const r4 = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: c4, target: "inbox", projectId: a.p2 })));
await act(() => m.registerDevPhotoUploadAction({ uploadId: r4.uploadId! }));
r = res(await act(() => m.discardInboxPhotoAction({ id: r4.uploadId! })));
check("discard open inbox photo removes row + document", r.ok === true && (await count("dev_photo_uploads", sql`id = ${r4.uploadId}`)) === 0 && (await count("documents", sql`entity_id = ${r4.uploadId}`)) === 0);

// ---------- org B attacks org A ----------
const cB = randomUUID();
const bOwn = res(await act(() => { loginAs(B); return m.requestDevPhotoUploadAction({ ...base, clientUploadId: cB, target: "inbox", projectId: b.p }); }));
check("B can upload to its own project", bOwn.ok === true);
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: randomUUID(), target: "inbox", projectId: a.p })));
check("B -> A's project rejected", r.ok === false && /not found/i.test(r.error ?? ""), JSON.stringify(r));
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: randomUUID(), target: "site_report", siteReportId: a.draft })));
check("B -> A's site report rejected", r.ok === false && /not found/i.test(r.error ?? ""), JSON.stringify(r));
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: randomUUID(), target: "inbox", projectId: b.p, villaId: a.v })));
check("B using A's unit rejected", r.ok === false, JSON.stringify(r));
r = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: c1, target: "inbox", projectId: b.p })));
check("B replaying A's client upload id is refused (no signed url)", r.ok === false && !r.signedUrl, JSON.stringify(r));
r = res(await act(() => m.registerDevPhotoUploadAction({ uploadId: up1 })));
check("B cannot register A's upload", r.ok === false && /not found/i.test(r.error ?? ""), JSON.stringify(r));
const upAopen = (await sql`select id from dev_photo_uploads where organization_id = ${A.orgId} and inbox_status = 'open' limit 1`);
const aOpenId = upAopen[0]?.id as string | undefined;
// make sure A has an open one
const cOpen = randomUUID();
loginAs(A);
const ro = res(await act(() => m.requestDevPhotoUploadAction({ ...base, clientUploadId: cOpen, target: "inbox", projectId: a.p })));
await act(() => m.registerDevPhotoUploadAction({ uploadId: ro.uploadId! }));
loginAs(B);
r = res(await act(() => m.attachInboxPhotoToSiteReportAction({ id: ro.uploadId!, siteReportId: b.draft })));
check("B attaching A's inbox photo to B's report rejected", r.ok === false && /not found/i.test(r.error ?? ""), JSON.stringify(r));
r = res(await act(() => m.attachInboxPhotoToPunchItemAction({ id: ro.uploadId!, punchItemId: b.pi })));
check("B attaching A's inbox photo to B's punch item rejected", r.ok === false);
r = res(await act(() => m.discardInboxPhotoAction({ id: ro.uploadId! })));
check("B cannot discard A's inbox photo", r.ok === false && (await count("dev_photo_uploads", sql`id = ${ro.uploadId}`)) === 1);
loginAs(A);
const mine = await act(() => m.attachInboxPhotoToSiteReportAction({ id: (aOpenId ?? ro.uploadId)!, siteReportId: b.draft }));
check("A attaching to B's report rejected", res(mine).ok === false && /not found/i.test(res(mine).error ?? ""));
const bInbox = await q.listInboxPhotos(B.orgId);
const aInbox = await q.listInboxPhotos(A.orgId);
check("inbox reads are org-scoped", bInbox.every((x) => x.projectId === b.p) && aInbox.every((x) => x.projectId === a.p || x.projectId === a.p2));
const opts = await q.listAttachOptions(B.orgId);
check("attach options are org-scoped", opts.reports.every((x) => [b.draft, b.draft2, b.otherProjReport].includes(x.id)) && opts.punchItems.every((x) => [b.pi, b.pi2].includes(x.id)));
check("B's own upload never touched by attacks", (await sql`select upload_status from dev_photo_uploads where client_upload_id = ${cB}`)[0].upload_status === "pending");

await done();

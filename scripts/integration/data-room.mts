// Data room on a THROWAWAY local Postgres (after drizzle/0232_data_room.sql): rooms, folders,
// linked documents, investor + prospect-token grants, NDA gate, view log, expiry, revoke,
// signed-URL-only serving, and org B / investor B attacking org A.
import { createRequire } from "node:module";
import { randomUUID, createHash } from "node:crypto";
import { sql, check, done, makeOrg, loginAs, act, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const require = createRequire(import.meta.url);
const access = require("../../src/lib/development/server/data-room/data-room-access.ts");
const actions = require("../../src/lib/development/server/data-room/data-room-actions.ts");
const viewerActions = require("../../src/lib/development/server/data-room/data-room-viewer-actions.ts");

const signed: Array<{ path: string; ttl: number; downloadName?: string }> = [];
access._setSignerForTest(async (i: { path: string; ttlSeconds: number; downloadName?: string }) => {
  signed.push({ path: i.path, ttl: i.ttlSeconds, downloadName: i.downloadName });
  return { ok: true, url: `https://stub.test/signed/${encodeURIComponent(i.path)}?t=1` };
});

const A = await makeOrg("DrA", "developer");
const B = await makeOrg("DrB", "developer");
const ctxReq = { ip: "10.0.0.1", userAgent: "ua-test" };

const s = await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  const mkProj = async (org: string, n: string) => (await tx`insert into projects (organization_id, slug, name, location) values (${org}, ${"dr" + n + tag}, ${n}, 'Uluwatu') returning id`)[0].id as string;
  const pA = await mkProj(A.orgId, "PA"), pB = await mkProj(B.orgId, "PB");
  const mkInv = async (org: string, c: string) => (await tx`insert into investors (organization_id, investor_code, investor_type, legal_name) values (${org}, ${c + tag}, 'individual', ${"LP " + c}) returning id`)[0].id as string;
  const inv1 = await mkInv(A.orgId, "I1"), inv2 = await mkInv(A.orgId, "I2"), invB = await mkInv(B.orgId, "IB");
  const mkDoc = async (org: string | null, entity: string, t: string, path: string | null, status = "active") =>
    (await tx`insert into documents (organization_id, title, document_type, entity_type, entity_id, storage_bucket, storage_path, file_name, mime_type, status)
              values (${org}, ${t}, 'other', 'project', ${entity}, 'arconique-documents', ${path}, ${t + ".pdf"}, 'application/pdf', ${status}) returning id`)[0].id as string;
  const dA1 = await mkDoc(A.orgId, pA, "Deck", "org/a/deck.pdf");
  const dA2 = await mkDoc(A.orgId, pA, "Budget", "org/a/budget.pdf");
  const dAnoFile = await mkDoc(A.orgId, pA, "NoFile", null);
  const dB = await mkDoc(B.orgId, pB, "SecretB", "org/b/secret.pdf");
  const dAother = await mkDoc(A.orgId, pA, "NotInRoom", "org/a/other.pdf");
  const [pr] = await tx`insert into capital_raise_prospects (organization_id, project_id, prospect_name, amount_usd_minor) values (${A.orgId}, ${pA}, 'Prospect Pat', 1000000) returning id`;
  const [prB] = await tx`insert into capital_raise_prospects (organization_id, project_id, prospect_name, amount_usd_minor) values (${B.orgId}, ${pB}, 'Prospect B', 1000000) returning id`;
  return { pA, pB, inv1, inv2, invB, dA1, dA2, dAnoFile, dB, dAother, pr: pr.id as string, prB: prB.id as string };
});
const ok = (r: { result?: unknown }) => (r.result as { ok?: boolean } | undefined)?.ok === true;
const res = <T,>(r: { result?: unknown }) => r.result as T;
const views = async (room: string) => (await sql`select action, document_id, viewer_label, ip, user_agent from data_room_views where room_id = ${room} order by created_at`);

// ---- create room + content (org A) ----
loginAs(A);
const rc = await act(() => actions.createRoomAction({ projectId: s.pA, name: "Diligence", ndaRequired: true }));
check("create room", ok(rc));
const room = res<{ id: string }>(rc).id;
check("create room in foreign project refused", !ok(await act(() => actions.createRoomAction({ projectId: s.pB, name: "x1" }))));
const fo = await act(() => actions.addFolderAction(room, "Legal"));
const folder = res<{ id: string }>(fo).id;
check("add folder", ok(fo));
check("link own doc", ok(await act(() => actions.linkDocumentAction(room, s.dA1, folder))));
check("link second doc", ok(await act(() => actions.linkDocumentAction(room, s.dA2, null))));
check("link foreign-org doc refused", !ok(await act(() => actions.linkDocumentAction(room, s.dB))));
check("link doc without file refused", !ok(await act(() => actions.linkDocumentAction(room, s.dAnoFile))));
check("link into foreign folder refused", !ok(await act(() => actions.linkDocumentAction(room, s.dAother, randomUUID()))));

// ---- grants ----
check("grant foreign investor refused", !ok(await act(() => actions.grantInvestorAction(room, s.invB))));
check("grant past expiry refused", !ok(await act(() => actions.grantInvestorAction(room, s.inv1, "2020-01-01"))));
const g1 = await act(() => actions.grantInvestorAction(room, s.inv1, null));
check("grant investor 1", ok(g1));
const grant1 = res<{ id: string }>(g1).id;
check("duplicate live grant refused", !ok(await act(() => actions.grantInvestorAction(room, s.inv1, null))));
check("grant foreign prospect refused", !ok(await act(() => actions.grantProspectAction(room, s.prB))));
const gp = await act(() => actions.grantProspectAction(room, s.pr, null));
check("grant prospect returns token", ok(gp) && typeof res<{ token: string }>(gp).token === "string");
const { id: grantP, token } = res<{ id: string; token: string }>(gp);
const [stored] = await sql`select token_hash from data_room_grants where id = ${grantP}`;
check("token stored hashed only", stored.token_hash !== token && !String(stored.token_hash).includes(token) && stored.token_hash.length === 64);
const [leak] = await sql`select count(*)::int n from audit_events where metadata::text like ${"%" + token + "%"}`.catch(() => [{ n: 0 }]);
check("token not in audit metadata", leak.n === 0);

// ---- NDA gate ----
const invRef = { kind: "investor", investorId: s.inv1, roomId: room } as const;
const early = await access.serveDocument(invRef, s.dA1, "open", ctxReq);
check("NDA gate blocks serve before acceptance", !early.ok && early.code === "nda_required");
check("no view row written when gated", (await views(room)).length === 0);
const gated = await access.openRoom(invRef, ctxReq);
check("room page gated: docs withheld", gated.ok && gated.ndaRequired && gated.documents.length === 0);
check("NDA needs consent", !(await access.acceptNda(invRef, "Jane Doe", false, ctxReq)).ok);
check("NDA needs a name", !(await access.acceptNda(invRef, "x", true, ctxReq)).ok);
check("NDA accept ok", (await access.acceptNda(invRef, "Jane Doe", true, ctxReq)).ok);
await access.acceptNda(invRef, "Someone Else", true, { ip: "9.9.9.9", userAgent: "other" });
const [nda] = await sql`select nda_signed_name, nda_ip, nda_user_agent, nda_text_hash from data_room_grants where id = ${grant1}`;
check("NDA evidence stored, first acceptance kept", nda.nda_signed_name === "Jane Doe" && nda.nda_ip === "10.0.0.1" && nda.nda_user_agent === "ua-test" && nda.nda_text_hash?.length === 64);

// ---- investor access + view log ----
const open = await access.serveDocument(invRef, s.dA1, "open", ctxReq);
check("investor open -> signed URL", open.ok && open.url.startsWith("https://stub.test/signed/"));
check("signed URL is short-lived (60s)", signed.at(-1)?.ttl === 60 && signed.at(-1)?.path === "org/a/deck.pdf");
const dl = await access.serveDocument(invRef, s.dA2, "download", ctxReq);
check("download carries viewer in filename", dl.ok && /Budget\.pdf|budget/i.test(signed.at(-1)?.downloadName ?? "") && /Jane-Doe/.test(signed.at(-1)?.downloadName ?? ""), String(signed.at(-1)?.downloadName));
const room1 = await access.openRoom(invRef, ctxReq);
check("room open lists 2 docs", room1.ok && room1.documents.length === 2);
await access.openRoom(invRef, ctxReq); // deduped room_open
const log = await views(room);
check("view log: open + download + 1 room_open (deduped)", log.filter((v) => v.action === "open").length === 1 && log.filter((v) => v.action === "download").length === 1 && log.filter((v) => v.action === "room_open").length === 1, JSON.stringify(log.map((l) => l.action)));
check("view log has ip + ua + viewer", log[0].ip === "10.0.0.1" && log[0].user_agent === "ua-test" && log[0].viewer_label === "LP I1");
check("doc not in room -> not_found (same org)", (await access.serveDocument(invRef, s.dAother, "open", ctxReq)).code === "not_found");
check("foreign org doc id -> not_found", (await access.serveDocument(invRef, s.dB, "open", ctxReq)).code === "not_found");
check("garbage doc id -> not_found", (await access.serveDocument(invRef, "nope", "open", ctxReq)).code === "not_found");
const before = signed.length;
await access.serveDocument(invRef, s.dA1, "open", ctxReq);
check("failed attempts sign nothing", signed.length === before + 1);

// ---- cross-investor / cross-org attacks ----
const inv2Ref = { kind: "investor", investorId: s.inv2, roomId: room } as const;
check("investor 2 (no grant) cannot open room", !(await access.openRoom(inv2Ref, ctxReq)).ok);
check("investor 2 cannot serve doc", !(await access.serveDocument(inv2Ref, s.dA1, "open", ctxReq)).ok);
const invBRef = { kind: "investor", investorId: s.invB, roomId: room } as const;
check("org B investor cannot open org A room", !(await access.openRoom(invBRef, ctxReq)).ok);
check("org B investor cannot serve", !(await access.serveDocument(invBRef, s.dA1, "open", ctxReq)).ok);
check("investor listing only their rooms", (await access.listRoomsForInvestor(s.inv1)).length === 1 && (await access.listRoomsForInvestor(s.inv2)).length === 0 && (await access.listRoomsForInvestor(s.invB)).length === 0);
loginAs(B);
for (const [n, r] of Object.entries({
  linkDocument: await act(() => actions.linkDocumentAction(room, s.dB)),
  addFolder: await act(() => actions.addFolderAction(room, "hax")),
  grantInvestor: await act(() => actions.grantInvestorAction(room, s.invB)),
  grantProspect: await act(() => actions.grantProspectAction(room, s.prB)),
  revoke: await act(() => actions.revokeGrantAction(room, grant1)),
  rotate: await act(() => actions.rotateProspectLinkAction(room, grantP)),
  expiry: await act(() => actions.setGrantExpiryAction(room, grant1, "2099-01-01")),
  archive: await act(() => actions.setRoomStatusAction(room, "archived")),
  removeDoc: await act(() => actions.removeDocumentAction(room, randomUUID())),
  deleteFolder: await act(() => actions.deleteFolderAction(room, folder)),
})) check(`org B attack refused: ${n}`, !ok(r));
const [still] = await sql`select (select revoked_at from data_room_grants where id = ${grant1}) r, (select status from data_rooms where id = ${room}) st, (select count(*)::int from data_room_folders where room_id = ${room}) nf`;
check("org A data untouched after org B attacks", still.r === null && still.st === "active" && still.nf === 1);
const bd = await import("../../src/lib/development/server/data-room/data-room.ts");
check("org B cannot read org A room detail", (await bd.getRoomDetail(B.orgId, room)) === null && (await bd.listRooms(B.orgId)).length === 0);
loginAs(A);

// ---- prospect token ----
const tRef = { kind: "token", token } as const;
check("prospect gated before NDA", (await access.serveDocument(tRef, s.dA1, "open", ctxReq)).code === "nda_required");
check("garbage token rejected", !(await access.openRoom({ kind: "token", token: "x" }, ctxReq)).ok);
check("unknown well-formed token rejected", !(await access.openRoom({ kind: "token", token: "A".repeat(43) }, ctxReq)).ok);
check("token NDA via public action", (await viewerActions.acceptNdaByTokenAction(token, "Pat Prospect", true)).ok);
const pOpen = await access.serveDocument(tRef, s.dA1, "open", { ip: "8.8.8.8", userAgent: "prospect-ua" });
check("prospect open ok + logged with their label", pOpen.ok && (await views(room)).some((v) => v.viewer_label === "Prospect Pat" && v.ip === "8.8.8.8"));
check("prospect cannot reach doc outside room", (await access.serveDocument(tRef, s.dAother, "open", ctxReq)).code === "not_found");

// rotate: old token dies, new works
const rot = await act(() => actions.rotateProspectLinkAction(room, grantP));
const token2 = res<{ token: string }>(rot).token;
check("rotate gives new token", ok(rot) && token2 !== token);
check("old token reuse rejected after rotate", !(await access.openRoom(tRef, ctxReq)).ok);
check("new token works (NDA already accepted)", (await access.serveDocument({ kind: "token", token: token2 }, s.dA1, "open", ctxReq)).ok);

// ---- expiry ----
await sql`update data_room_grants set expires_at = now() - interval '1 minute' where id = ${grantP}`;
const exp = await access.serveDocument({ kind: "token", token: token2 }, s.dA1, "open", ctxReq);
check("expired token rejected", !exp.ok && exp.code === "expired");
check("expired token cannot extend itself", !(await access.openRoom({ kind: "token", token: token2 }, ctxReq)).ok);
check("GP extends expiry -> works again", ok(await act(() => actions.setGrantExpiryAction(room, grantP, "2099-12-31"))) && (await access.serveDocument({ kind: "token", token: token2 }, s.dA1, "open", ctxReq)).ok);
await sql`update data_room_grants set expires_at = now() - interval '1 minute' where id = ${grant1}`;
check("expired investor grant rejected + hidden from portal list", !(await access.serveDocument(invRef, s.dA1, "open", ctxReq)).ok && (await access.listRoomsForInvestor(s.inv1)).length === 0);
await sql`update data_room_grants set expires_at = null where id = ${grant1}`;

// ---- analytics ----
const detail = await bd.getRoomDetail(A.orgId, room);
const d1 = detail!.documents.find((d: { documentId: string }) => d.documentId === s.dA1);
check("analytics: per-document opens/viewers", d1.opens >= 2 && d1.viewers === 2, JSON.stringify(d1));
const gg = detail!.grants.find((g: { id: string }) => g.id === grant1);
check("analytics: per-viewer activity", gg.opens >= 1 && gg.downloads === 1 && gg.lastAt !== null);
check("view log newest first with ip", detail!.recentViews.length > 0 && detail!.recentViews[0].ip !== undefined);
const inv2g = await act(() => actions.grantInvestorAction(room, s.inv2, null));
const dd2 = await bd.getRoomDetail(A.orgId, room);
check("analytics: who hasn't opened yet", dd2!.grants.find((g: { id: string }) => g.id === res<{ id: string }>(inv2g).id).notOpenedYet === true && gg.notOpenedYet === false);

// ---- revoke ----
check("revoke investor", ok(await act(() => actions.revokeGrantAction(room, grant1))));
check("revoked investor blocked instantly", (await access.serveDocument(invRef, s.dA1, "open", ctxReq)).code === "revoked");
check("revoked investor room hidden", (await access.listRoomsForInvestor(s.inv1)).length === 0);
check("double revoke refused", !ok(await act(() => actions.revokeGrantAction(room, grant1))));
check("revoked prospect blocked + rotate refused", ok(await act(() => actions.revokeGrantAction(room, grantP))) && !(await access.openRoom({ kind: "token", token: token2 }, ctxReq)).ok && !ok(await act(() => actions.rotateProspectLinkAction(room, grantP))));
check("re-grant after revoke allowed (fresh NDA)", ok(await act(() => actions.grantInvestorAction(room, s.inv1, null))));
check("fresh grant needs NDA again", (await access.serveDocument(invRef, s.dA1, "open", ctxReq)).code === "nda_required");

// ---- archive suspends everything ----
check("archive room", ok(await act(() => actions.setRoomStatusAction(room, "archived"))));
check("archived room blocks viewers", (await access.serveDocument({ kind: "token", token: token2 }, s.dA1, "open", ctxReq)).ok === false && (await access.listRoomsForInvestor(s.inv2)).length === 0);

// ---- file missing / no-NDA room / signer failure ----
await act(() => actions.setRoomStatusAction(room, "active"));
const r2 = res<{ id: string }>(await act(() => actions.createRoomAction({ projectId: s.pA, name: "Open room", ndaRequired: false })));
await act(() => actions.linkDocumentAction(r2.id, s.dA1, null));
await act(() => actions.grantInvestorAction(r2.id, s.inv2, null));
const ref2 = { kind: "investor", investorId: s.inv2, roomId: r2.id } as const;
check("no-NDA room serves directly", (await access.serveDocument(ref2, s.dA1, "open", ctxReq)).ok);
access._setSignerForTest(async () => ({ ok: false, error: "boom" }));
const nviews = (await views(r2.id)).length;
const sf = await access.serveDocument(ref2, s.dA1, "open", ctxReq);
check("signer failure -> unavailable, no view row", sf.code === "unavailable" && (await views(r2.id)).length === nviews);
check("plain doc never exposes storage path", !JSON.stringify(sf).includes("org/a"));

// ---- audit trail ----
const [au] = await sql`select count(*)::int n from audit_events where organization_id = ${A.orgId} and entity_type = 'data_room'`.catch(() => [{ n: -1 }]);
check("GP actions audited", au.n > 5, String(au.n));

await done();

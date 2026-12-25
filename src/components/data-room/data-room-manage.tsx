"use client";

import { humanize } from "@/lib/display";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { inputCls, selectCls } from "@/components/admin/form-shell";
import {
  addFolderAction, createRoomAction, deleteFolderAction, grantInvestorAction, grantProspectAction, linkDocumentAction,
  removeDocumentAction, revokeGrantAction, rotateProspectLinkAction, setGrantExpiryAction, setRoomStatusAction, uploadRoomDocumentAction,
} from "@/lib/development/server/data-room/data-room-actions";
import { formatDate } from "@/lib/utils";

type R = { ok: boolean; error?: string };

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = <T extends R>(fn: () => Promise<T>, onOk?: (r: T) => void) => {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else onOk?.(r);
      router.refresh();
    });
  };
  return { pending, error, run, router };
}

export function NewRoomForm({ projects }: { projects: Array<{ id: string; name: string }> }) {
  const { pending, error, run, router } = useRun();
  const [projectId, setProjectId] = useState("");
  const [name, setName] = useState("");
  const [nda, setNda] = useState(true);
  return (
    <section className="card p-4 flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-[12px] text-ink-3">Project
        <select className={selectCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">Choose a project</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
      <label className="flex flex-col gap-1 text-[12px] text-ink-3">Room name
        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Series A diligence" /></label>
      <label className="flex items-center gap-2 text-[13px] text-ink-2"><input type="checkbox" checked={nda} onChange={(e) => setNda(e.target.checked)} /> Require confidentiality acceptance</label>
      <Button disabled={pending || !projectId || name.trim().length < 2} onClick={() => run(() => createRoomAction({ projectId, name, ndaRequired: nda }), (r) => router.push(`/development-os/data-rooms/${(r as { id: string }).id}`))}>Create room</Button>
      {error ? <span className="text-[13px] text-danger">{error}</span> : null}
    </section>
  );
}

interface Room {
  id: string; status: string; ndaRequired: boolean; watermark: boolean;
  folders: Array<{ id: string; name: string }>;
  documents: Array<{ linkId: string; documentId: string; title: string; fileName: string | null; folderId: string | null; opens: number; downloads: number; viewers: number; lastAt: string | null }>;
  grants: Array<{ id: string; label: string; kind: "investor" | "prospect"; status: string; expiresAt: string | null; ndaAcceptedAt: string | null; ndaSignedName: string | null; opens: number; downloads: number; lastAt: string | null; notOpenedYet: boolean }>;
  recentViews: Array<{ id: string; at: string; viewer: string; action: string; documentTitle: string | null; ip: string | null; userAgent: string | null }>;
}

const tone = (s: string) => (s === "active" ? "ok" : s === "expired" ? "warn" : "danger") as "ok" | "warn" | "danger";
const dt = (s: string | null) => (s ? formatDate(new Date(s), "short") : "-");

export function RoomManager({ room, investors, prospects, linkable }: {
  room: Room;
  investors: Array<{ id: string; name: string }>;
  prospects: Array<{ id: string; name: string; projectName: string | null }>;
  linkable: Array<{ id: string; title: string; documentType: string }>;
}) {
  const { pending, error, run } = useRun();
  const [folder, setFolder] = useState("");
  const [docId, setDocId] = useState("");
  const [docFolder, setDocFolder] = useState("");
  const [invId, setInvId] = useState("");
  const [prId, setPrId] = useState("");
  const [expiry, setExpiry] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const showLink = (token: string) => setLink(`${origin}/data-room/${token}`);

  return (
    <div className="flex flex-col gap-6">
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
      {link ? (
        <div className="card p-4 flex flex-col gap-2">
          <div className="text-[13px] font-medium text-ink">Secret link - copy it now, it is not shown again</div>
          <input className={inputCls} readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          <div className="text-[12px] text-ink-3">Only a hash is stored. Anyone with the link can enter after accepting the terms until it expires or you revoke it.</div>
          <div><Button onClick={() => setLink(null)}>Done</Button></div>
        </div>
      ) : null}

      <section className="card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-ink">Documents</h2>
          <Button disabled={pending} onClick={() => run(() => setRoomStatusAction(room.id, room.status === "active" ? "archived" : "active"))}>
            {room.status === "active" ? "Archive room (suspends all access)" : "Reopen room"}</Button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <input className={inputCls} placeholder="New folder" value={folder} onChange={(e) => setFolder(e.target.value)} maxLength={80} />
          <Button disabled={pending || !folder.trim()} onClick={() => run(() => addFolderAction(room.id, folder), () => setFolder(""))}>Add folder</Button>
          {room.folders.map((f) => (
            <span key={f.id} className="text-[12px] text-ink-2 border border-line-soft rounded px-2 py-1">{f.name}{" "}
              <button className="text-danger" disabled={pending} onClick={() => run(() => deleteFolderAction(room.id, f.id))} aria-label={`Delete folder ${f.name}`}>x</button></span>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <select className={selectCls} value={docId} onChange={(e) => setDocId(e.target.value)}>
            <option value="">Link an existing document</option>
            {linkable.map((d) => <option key={d.id} value={d.id}>{d.title} ({humanize(d.documentType)})</option>)}
          </select>
          <select className={selectCls} value={docFolder} onChange={(e) => setDocFolder(e.target.value)}>
            <option value="">No folder</option>
            {room.folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <Button disabled={pending || !docId} onClick={() => run(() => linkDocumentAction(room.id, docId, docFolder || null), () => setDocId(""))}>Link</Button>
        </div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const fd = new FormData(form);
          fd.set("roomId", room.id);
          if (docFolder) fd.set("folderId", docFolder);
          run(() => uploadRoomDocumentAction(fd), () => form.reset());
        }}>
          <input type="file" name="file" required className="text-[13px]" />
          <input className={inputCls} name="title" placeholder="Title (optional)" maxLength={200} />
          <Button type="submit" disabled={pending}>Upload (max 25 MB)</Button>
        </form>
        {room.documents.length === 0 ? <p className="text-[13px] text-ink-3">No documents yet.</p> : (
          <table className="data w-full text-[13px]">
            <thead><tr><th className="text-left">Document</th><th className="text-left">Folder</th><th className="text-right">Opens</th><th className="text-right">Downloads</th><th className="text-right">Viewers</th><th className="text-left">Last</th><th /></tr></thead>
            <tbody>
              {room.documents.map((x) => (
                <tr key={x.linkId}>
                  <td className="row-title">{x.title}</td><td>{room.folders.find((f) => f.id === x.folderId)?.name ?? "-"}</td>
                  <td className="text-right num">{x.opens}</td><td className="text-right num">{x.downloads}</td><td className="text-right num">{x.viewers}</td><td>{dt(x.lastAt)}</td>
                  <td className="text-right"><button className="text-danger underline" disabled={pending} onClick={() => run(() => removeDocumentAction(room.id, x.linkId))}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card p-4 flex flex-col gap-3">
        <h2 className="text-[14px] font-semibold text-ink">Access</h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[12px] text-ink-3">Expires (optional)
            <input type="date" className={inputCls} value={expiry} onChange={(e) => setExpiry(e.target.value)} /></label>
          <select className={selectCls} value={invId} onChange={(e) => setInvId(e.target.value)}>
            <option value="">Investor (portal user)</option>
            {investors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
          <Button disabled={pending || !invId} onClick={() => run(() => grantInvestorAction(room.id, invId, expiry || null), () => setInvId(""))}>Grant access</Button>
          <select className={selectCls} value={prId} onChange={(e) => setPrId(e.target.value)}>
            <option value="">Prospect (secret link)</option>
            {prospects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.projectName ? ` - ${p.projectName}` : ""}</option>)}
          </select>
          <Button disabled={pending || !prId} onClick={() => run(() => grantProspectAction(room.id, prId, expiry || null), (r) => { showLink((r as unknown as { token: string }).token); setPrId(""); })}>Create link</Button>
        </div>
        {room.grants.length === 0 ? <p className="text-[13px] text-ink-3">Nobody has access yet.</p> : (
          <table className="data w-full text-[13px]">
            <thead><tr><th className="text-left">Viewer</th><th className="text-left">Type</th><th className="text-left">Status</th><th className="text-left">Terms</th><th className="text-right">Opens</th><th className="text-right">Downloads</th><th className="text-left">Last activity</th><th className="text-left">Expires</th><th /></tr></thead>
            <tbody>
              {room.grants.map((g) => (
                <tr key={g.id}>
                  <td className="row-title">{g.label}{g.status === "active" && g.notOpenedYet ? <> <HandoffBadge tone="amber">not opened yet</HandoffBadge></> : null}</td>
                  <td>{humanize(g.kind)}</td><td><HandoffBadge tone={tone(g.status)}>{humanize(g.status)}</HandoffBadge></td>
                  <td>{room.ndaRequired ? (g.ndaAcceptedAt ? `${g.ndaSignedName} (${dt(g.ndaAcceptedAt)})` : "pending") : "n/a"}</td>
                  <td className="text-right num">{g.opens}</td><td className="text-right num">{g.downloads}</td><td>{dt(g.lastAt)}</td><td>{dt(g.expiresAt)}</td>
                  <td className="text-right whitespace-nowrap">
                    {g.status !== "revoked" ? (<>
                      {g.kind === "prospect" ? <button className="underline mr-3" disabled={pending} onClick={() => run(() => rotateProspectLinkAction(room.id, g.id), (r) => showLink((r as unknown as { token: string }).token))}>New link</button> : null}
                      <button className="underline mr-3" disabled={pending} onClick={() => run(() => setGrantExpiryAction(room.id, g.id, expiry || null))}>Set expiry</button>
                      <button className="text-danger underline" disabled={pending} onClick={() => run(() => revokeGrantAction(room.id, g.id))}>Revoke</button>
                    </>) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="text-[12px] text-ink-3">&quot;Set expiry&quot; applies the date chosen above (blank = no expiry). Revoking takes effect on the very next request.</p>
      </section>

      <section className="card p-4 flex flex-col gap-3">
        <h2 className="text-[14px] font-semibold text-ink">View log</h2>
        {room.recentViews.length === 0 ? <p className="text-[13px] text-ink-3">Nothing viewed yet.</p> : (
          <table className="data w-full text-[13px]">
            <thead><tr><th className="text-left">When</th><th className="text-left">Viewer</th><th className="text-left">Action</th><th className="text-left">Document</th><th className="text-left">IP</th><th className="text-left">Browser</th></tr></thead>
            <tbody>
              {room.recentViews.map((v) => (
                <tr key={v.id}><td>{new Date(v.at).toISOString().replace("T", " ").slice(0, 16)} UTC</td><td>{v.viewer}</td><td>{v.action.replace("_", " ")}</td><td>{v.documentTitle ?? "-"}</td><td>{v.ip ?? "-"}</td><td className="max-w-[260px] truncate" title={v.userAgent ?? ""}>{v.userAgent ?? "-"}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

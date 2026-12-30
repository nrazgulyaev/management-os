"use client";

import { askConfirm, askText } from "@/components/ui/ask";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  deletePunchItemAction,
  updatePunchItemAction,
} from "@/lib/development/server/punch-list/punch-actions";
import { FieldQueueBanner, useFieldGroup, wakeSync } from "@/components/field/field-queue-status";
import { enqueueFieldOp, queueOfflinePhoto } from "@/lib/development/client/offline-queue";
import { effectiveStatus } from "@/lib/development/client/field-op-pure";
import { newClientId } from "@/lib/development/client/photo-drain";
import { deletePunchPhotoAction } from "@/lib/development/server/punch-list/punch-photo-actions";
import { PUNCH_PRIORITIES, PUNCH_TRADES, parseBulkLines, type PunchStatus } from "@/lib/development/punch-list/punch-pure";

export interface Opts {
  projects: { id: string; name: string }[];
  villas: { id: string; project_id: string; label: string }[];
  vendors: { id: string; name: string }[];
  users: { id: string; name: string }[];
  drawings: { id: string; project_id: string; label: string }[];
}

const PUNCH_SCOPE = { kindPrefix: "punch.", photoTarget: "punch_item" } as const;

/**
 * Drives the offline queue for the punch list and tells the truth about it
 * ("Saved on this device · N waiting to sync", failures, retry). Refreshes the
 * page when the queue finishes draining so synced snags appear.
 */
export function PunchSyncBanner({ viewerId }: { viewerId: string }) {
  const router = useRouter();
  const q = useFieldGroup("*", viewerId, true, PUNCH_SCOPE);
  const had = useRef(0);
  const open = q.summary.waiting + q.summary.failed;
  useEffect(() => {
    if (had.current > 0 && open === 0) router.refresh();
    had.current = open;
  }, [open, router]);
  return <FieldQueueBanner q={q} noun="punch list" />;
}

const human = (s: string) => s.replace(/_/g, " ");

function Msg({ m }: { m: { ok: boolean; text: string } | null }) {
  if (!m) return null;
  return (
    <p className={`text-[12px] ${m.ok ? "text-ok" : "text-danger"}`} role={m.ok ? "status" : "alert"}>
      {m.text}
    </p>
  );
}

/** Add one snag, or paste a walk-through list (one per line). */
export function AddPunch({ opts, viewerId, defaultProjectId, defaultVillaId }: { opts: Opts; viewerId: string; defaultProjectId?: string; defaultVillaId?: string }) {
  const [mode, setMode] = useState<"one" | "bulk">("bulk");
  const [projectId, setProjectId] = useState(defaultProjectId ?? opts.projects[0]?.id ?? "");
  const [villaId, setVillaId] = useState(defaultVillaId ?? "");
  const [trade, setTrade] = useState("other");
  const [priority, setPriority] = useState("medium");
  const [vendorId, setVendorId] = useState("");
  const [assignee, setAssignee] = useState("");
  const [due, setDue] = useState("");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [text, setText] = useState("");
  const [drawingId, setDrawingId] = useState("");
  const [sheetRef, setSheetRef] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const villas = useMemo(() => opts.villas.filter((v) => v.project_id === projectId), [opts.villas, projectId]);
  const drawings = useMemo(() => opts.drawings.filter((d) => d.project_id === projectId), [opts.drawings, projectId]);
  const preview = useMemo(() => (mode === "bulk" ? parseBulkLines(text) : null), [mode, text]);
  const q = useFieldGroup("*", viewerId, false, PUNCH_SCOPE);

  function submit() {
    setMsg(null);
    const common = {
      projectId, villaId: villaId || null, trade: trade as (typeof PUNCH_TRADES)[number], priority: priority as (typeof PUNCH_PRIORITIES)[number],
      vendorId: vendorId || null, assigneeUserId: assignee || null, dueDate: due || null,
    };
    // Offline-first: each snag is queued on this device (own client id), then synced in order.
    const lines = mode === "bulk"
      ? parseBulkLines(text).lines.map((l) => ({ location: l.location, trade: l.trade ?? common.trade, description: l.description }))
      : [{ location: location || null, trade: common.trade, description: description.trim() }];
    start(async () => {
      if (lines.length === 0) return setMsg({ ok: false, text: "No snags found. Write one per line." });
      for (const l of lines) {
        const id = newClientId();
        await enqueueFieldOp({
          id, kind: "punch.create", group: id, owner: viewerId, barrier: true,
          payload: { projectId: common.projectId, villaId: common.villaId, trade: l.trade, priority: common.priority, vendorId: common.vendorId, assigneeUserId: common.assigneeUserId, dueDate: common.dueDate, location: l.location, description: l.description },
        });
      }
      wakeSync();
      setMsg({ ok: true, text: `${lines.length} snag${lines.length === 1 ? "" : "s"} saved on this device; syncing when online.` });
      setText(""); setDescription(""); setLocation("");
      void q.kick();
    });
  }

  if (opts.projects.length === 0) return <p className="text-sm text-ink-3">Create a project first.</p>;
  const canSubmit = projectId && (mode === "bulk" ? (preview?.lines.length ?? 0) > 0 : description.trim().length > 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Button size="sm" variant={mode === "bulk" ? "primary" : "secondary"} onClick={() => setMode("bulk")}>Walk-through (many)</Button>
        <Button size="sm" variant={mode === "one" ? "primary" : "secondary"} onClick={() => setMode("one")}>Single snag</Button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <Field label="Project">
          <select className={selectCls} value={projectId} onChange={(e) => { setProjectId(e.target.value); setVillaId(""); setDrawingId(""); }}>
            {opts.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Unit">
          <select className={selectCls} value={villaId} onChange={(e) => setVillaId(e.target.value)}>
            <option value="">Whole project / common areas</option>
            {villas.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </Field>
        <Field label="Trade (default)">
          <select className={selectCls} value={trade} onChange={(e) => setTrade(e.target.value)}>
            {PUNCH_TRADES.map((t) => <option key={t} value={t}>{human(t)}</option>)}
          </select>
        </Field>
        <Field label="Priority">
          <select className={selectCls} value={priority} onChange={(e) => setPriority(e.target.value)}>
            {PUNCH_PRIORITIES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Contractor">
          <select className={selectCls} value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
            <option value="">Not assigned</option>
            {opts.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </Field>
        <Field label="Assignee (our side)">
          <select className={selectCls} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Nobody</option>
            {opts.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="Due date">
          <input type="date" className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        {mode === "one" && (
          <Field label="Room / location">
            <input className={inputCls} value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} placeholder="Master bath" />
          </Field>
        )}
      </div>
      {mode === "bulk" ? (
        <Field label="Snags, one per line" hint="Format: room | description | trade (trade optional). A line without | is a description only.">
          <textarea className={textareaCls} rows={8} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={"Master bath | Cracked tile by shower | tiling\nKitchen | Cabinet door misaligned | carpentry\nLoose handle on front door"} />
          {preview && text.trim() && (
            <span className="text-[11px] text-ink-3">{preview.lines.length} snag{preview.lines.length === 1 ? "" : "s"} recognised{preview.skipped ? `, ${preview.skipped} line(s) skipped` : ""}.</span>
          )}
        </Field>
      ) : (
        <>
          <Field label="Description" required>
            <textarea className={textareaCls} rows={3} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="Drawing (optional reference)">
              <select className={selectCls} value={drawingId} onChange={(e) => setDrawingId(e.target.value)}>
                <option value="">None</option>
                {drawings.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </Field>
            <Field label="Sheet / grid ref">
              <input className={inputCls} value={sheetRef} maxLength={100} onChange={(e) => setSheetRef(e.target.value)} placeholder="A-102, grid C4" />
            </Field>
          </div>
        </>
      )}
      <div className="flex items-center gap-3">
        <Button size="sm" variant="accent" disabled={pending || !canSubmit} onClick={submit}>{pending ? "Saving…" : mode === "bulk" ? "Add all" : "Add snag"}</Button>
        {!q.online && <span className="text-[11px] text-ink-3">Offline: snags are saved on this device.</span>}
        <Msg m={msg} />
      </div>
      <PendingSnags viewerId={viewerId} />
    </div>
  );
}

/** Snags created on this device that the server has not confirmed yet: can already take photos / status moves. */
function PendingSnags({ viewerId }: { viewerId: string }) {
  const q = useFieldGroup("*", viewerId, false, PUNCH_SCOPE);
  const [skipped, setSkipped] = useState<string | null>(null);
  const creates = q.ops.filter((o) => o.kind === "punch.create" && o.owner === viewerId);
  if (creates.length === 0) return null;
  const toStatus = (id: string, to: PunchStatus) =>
    enqueueFieldOp({ kind: "punch.transition", group: id, owner: viewerId, payload: { itemClientId: id, to } }).then(() => { wakeSync(); void q.kick(); });
  const addPhoto = async (id: string, files: FileList | null) => {
    setSkipped(null);
    const bad: string[] = [];
    for (const file of Array.from(files ?? [])) {
      if (!ALLOWED.includes(file.type)) { bad.push(`${file.name}: unsupported type`); continue; }
      if (file.size > 10 * 1024 * 1024) { bad.push(`${file.name}: over 10 MB`); continue; }
      await queueOfflinePhoto({ blob: file, metadata: { target: "punch_item", targetClientId: id, group: id, owner: viewerId, photoKind: "before", fileName: file.name } })
        .catch(() => bad.push(`${file.name}: could not be saved on this device`));
    }
    if (bad.length) setSkipped(`Not saved. ${bad.join("; ")}`);
    wakeSync();
    void q.kick();
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="text-[12px] text-ink-3">Saved on this device, not yet on the server</div>
      {skipped && <Msg m={{ ok: false, text: skipped }} />}
      {creates.map((o) => {
        const st = effectiveStatus("open", q.ops, o.id, viewerId);
        const nPhotos = q.photos.filter((p) => p.metadata.targetClientId === o.id).length;
        return (
          <div key={o.id} className="flex flex-wrap items-center gap-2 rounded border border-line-soft px-3 py-2 text-[13px]">
            <span className="flex-1 min-w-[160px] text-ink">{String(o.payload.description)}{o.payload.location ? ` · ${String(o.payload.location)}` : ""}</span>
            <span className="text-[11px] text-ink-3">{o.failed ? `Could not sync: ${o.lastError ?? ""}` : `${human(st)} · waiting to sync`}{nPhotos ? ` · ${nPhotos} photo${nPhotos === 1 ? "" : "s"}` : ""}</span>
            {st === "open" && <Button size="sm" variant="secondary" onClick={() => void toStatus(o.id, "in_progress")}>Start</Button>}
            {(st === "open" || st === "in_progress") && <Button size="sm" variant="secondary" onClick={() => void toStatus(o.id, "ready_for_review")}>Ready for review</Button>}
            <label className="text-[12px] underline cursor-pointer">
              Add photo
              <input type="file" accept="image/*" multiple capture="environment" className="sr-only" onChange={(e) => void addPhoto(o.id, e.target.files)} />
            </label>
          </div>
        );
      })}
    </div>
  );
}

/** Status buttons for one row; sending back from review asks for a reason. */
export function PunchStatusButtons({ id, status, viewerId }: { id: string; status: string; viewerId: string }) {
  const q = useFieldGroup(id, viewerId, false);
  const [pending, setPending] = useState(false);
  // Optimistic: show the status this snag will have once queued moves are applied.
  const st = effectiveStatus(status, q.ops, id, viewerId);
  const queued = st !== status;
  function go(to: PunchStatus, reason?: string) {
    setPending(true);
    void enqueueFieldOp({ kind: "punch.transition", group: id, owner: viewerId, payload: { itemId: id, to, reason: reason ?? null } })
      .then(() => { wakeSync(); return q.kick(); })
      .finally(() => setPending(false));
  }
  const status_ = st;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {status_ === "open" && <Button size="sm" variant="secondary" disabled={pending} onClick={() => go("in_progress")}>Start</Button>}
      {(status_ === "open" || status_ === "in_progress") && <Button size="sm" variant="secondary" disabled={pending} onClick={() => go("ready_for_review")}>Ready for review</Button>}
      {status_ === "in_progress" && <Button size="sm" variant="ghost" disabled={pending} onClick={() => go("open")}>Back to open</Button>}
      {status_ === "ready_for_review" && (
        <>
          <Button size="sm" variant="accent" disabled={pending} onClick={() => go("closed")}>Accept and close</Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={async () => {
            const reason = await askText("Send this back?", { label: "What is still wrong", type: "note", confirmLabel: "Send back" });
            if (reason) go("open", reason);
          }}>Reject</Button>
        </>
      )}
      {status_ === "closed" && <Button size="sm" variant="ghost" disabled={pending} onClick={() => go("open")}>Reopen</Button>}
      {queued && <span className="text-[11px] text-ink-3">saved on this device</span>}
      {q.summary.failed > 0 && <span className="text-[11px] text-danger" title={q.summary.errors.join(" ")}>sync failed</span>}
    </div>
  );
}

export function PunchDetailEditor({
  item, opts,
}: {
  item: { id: string; project_id: string; villa_id: string | null; location: string | null; trade: string; description: string; priority: string; vendor_id: string | null; assignee_user_id: string | null; due_date: string | null; drawing_id: string | null; sheet_ref: string | null };
  opts: Opts;
}) {
  const router = useRouter();
  const [f, setF] = useState({ ...item, location: item.location ?? "", due_date: item.due_date ?? "", sheet_ref: item.sheet_ref ?? "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const villas = opts.villas.filter((v) => v.project_id === item.project_id);
  const drawings = opts.drawings.filter((d) => d.project_id === item.project_id);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  function save() {
    setMsg(null);
    start(async () => {
      const r = await updatePunchItemAction({
        id: item.id, villaId: f.villa_id || null, location: f.location || null, trade: f.trade as (typeof PUNCH_TRADES)[number],
        description: f.description, priority: f.priority as (typeof PUNCH_PRIORITIES)[number], vendorId: f.vendor_id || null,
        assigneeUserId: f.assignee_user_id || null, dueDate: f.due_date || null, drawingId: f.drawing_id || null, sheetRef: f.sheet_ref || null,
      });
      setMsg(r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Field label="Unit">
          <select className={selectCls} value={f.villa_id ?? ""} onChange={(e) => setF((p) => ({ ...p, villa_id: e.target.value || null }))}>
            <option value="">Whole project / common areas</option>
            {villas.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </Field>
        <Field label="Room / location"><input className={inputCls} value={f.location} onChange={set("location")} maxLength={200} /></Field>
        <Field label="Trade">
          <select className={selectCls} value={f.trade} onChange={set("trade")}>{PUNCH_TRADES.map((t) => <option key={t} value={t}>{human(t)}</option>)}</select>
        </Field>
        <Field label="Priority">
          <select className={selectCls} value={f.priority} onChange={set("priority")}>{PUNCH_PRIORITIES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
        </Field>
        <Field label="Contractor">
          <select className={selectCls} value={f.vendor_id ?? ""} onChange={(e) => setF((p) => ({ ...p, vendor_id: e.target.value || null }))}>
            <option value="">Not assigned</option>{opts.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </Field>
        <Field label="Assignee">
          <select className={selectCls} value={f.assignee_user_id ?? ""} onChange={(e) => setF((p) => ({ ...p, assignee_user_id: e.target.value || null }))}>
            <option value="">Nobody</option>{opts.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="Due date"><input type="date" className={inputCls} value={f.due_date} onChange={set("due_date")} /></Field>
        <Field label="Drawing (reference)">
          <select className={selectCls} value={f.drawing_id ?? ""} onChange={(e) => setF((p) => ({ ...p, drawing_id: e.target.value || null }))}>
            <option value="">None</option>{drawings.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </Field>
        <Field label="Sheet / grid ref"><input className={inputCls} value={f.sheet_ref} onChange={set("sheet_ref")} maxLength={100} /></Field>
      </div>
      <Field label="Description"><textarea className={textareaCls} rows={3} value={f.description} onChange={set("description")} maxLength={2000} /></Field>
      <div className="flex items-center gap-3">
        <Button size="sm" variant="accent" disabled={pending || !f.description.trim()} onClick={save}>{pending ? "Saving…" : "Save changes"}</Button>
        <Msg m={msg} />
      </div>
    </div>
  );
}

export function DeletePunchButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button size="sm" variant="ghost" disabled={pending} onClick={async () => {
      if (!(await askConfirm("Delete this snag and its photos record?", "Delete", { danger: true }))) return;
      start(async () => {
        const r = await deletePunchItemAction(id);
        if (r.ok) router.push("/development-os/punch-list");
      });
    }}>Delete</Button>
  );
}

const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/heic"];

/** Before/after photo upload: queued on this device first, then synced (works offline). */
export function PunchPhotoUpload({ itemId, viewerId }: { itemId: string; viewerId: string }) {
  const [kind, setKind] = useState<"before" | "after">("before");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const q = useFieldGroup(itemId, viewerId, false);

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setMsg(null);
    let queued = 0;
    for (const file of Array.from(files)) {
      if (!ALLOWED.includes(file.type)) { setMsg({ ok: false, text: `${file.name}: unsupported type` }); continue; }
      if (file.size > 10 * 1024 * 1024) { setMsg({ ok: false, text: `${file.name}: over 10 MB` }); continue; }
      try {
        await queueOfflinePhoto({ blob: file, metadata: { target: "punch_item", targetId: itemId, group: itemId, owner: viewerId, photoKind: kind, fileName: file.name } });
        queued++;
      } catch {
        setMsg({ ok: false, text: `${file.name}: could not be saved on this device` });
      }
    }
    setBusy(false);
    if (ref.current) ref.current.value = "";
    if (queued) {
      wakeSync();
      setMsg((m) => m ?? { ok: true, text: `${queued} photo${queued === 1 ? "" : "s"} saved on this device${q.online ? "; uploading." : "; will upload when you are online."}` });
      void q.kick();
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <select className={`${selectCls} !w-auto`} value={kind} onChange={(e) => setKind(e.target.value as "before" | "after")}>
        <option value="before">Before (the defect)</option>
        <option value="after">After (fixed)</option>
      </select>
      <input ref={ref} type="file" accept="image/*" multiple capture="environment" disabled={busy} onChange={(e) => void onFiles(e.target.files)} className="text-[12px]" />
      <Msg m={msg} />
    </div>
  );
}

export function DeletePhotoButton({ photoId }: { photoId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" className="text-[11px] text-danger underline" disabled={pending}
      onClick={() => start(async () => { await deletePunchPhotoAction(photoId); router.refresh(); })}>
      remove
    </button>
  );
}

export function PrintButton() {
  return <Button size="sm" variant="secondary" onClick={() => window.print()}>Print</Button>;
}

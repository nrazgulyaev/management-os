"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  bulkCreatePunchItemsAction,
  createPunchItemAction,
  deletePunchItemAction,
  transitionPunchItemAction,
  updatePunchItemAction,
} from "@/lib/development/server/punch-list/punch-actions";
import { deletePunchPhotoAction } from "@/lib/development/server/punch-list/punch-photo-actions";
import { PUNCH_PRIORITIES, PUNCH_TRADES, parseBulkLines, type PunchStatus } from "@/lib/development/punch-list/punch-pure";

export interface Opts {
  projects: { id: string; name: string }[];
  villas: { id: string; project_id: string; label: string }[];
  vendors: { id: string; name: string }[];
  users: { id: string; name: string }[];
  drawings: { id: string; project_id: string; label: string }[];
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
export function AddPunch({ opts, defaultProjectId, defaultVillaId }: { opts: Opts; defaultProjectId?: string; defaultVillaId?: string }) {
  const router = useRouter();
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

  function submit() {
    setMsg(null);
    const common = {
      projectId, villaId: villaId || null, trade: trade as (typeof PUNCH_TRADES)[number], priority: priority as (typeof PUNCH_PRIORITIES)[number],
      vendorId: vendorId || null, assigneeUserId: assignee || null, dueDate: due || null,
    };
    start(async () => {
      if (mode === "bulk") {
        const r = await bulkCreatePunchItemsAction({ ...common, text });
        if (!r.ok) return setMsg({ ok: false, text: r.error });
        setMsg({ ok: true, text: `${r.created} snag${r.created === 1 ? "" : "s"} added${r.skipped ? `, ${r.skipped} skipped` : ""}.` });
        setText("");
      } else {
        const r = await createPunchItemAction({ ...common, location: location || null, description, drawingId: drawingId || null, sheetRef: sheetRef || null });
        if (!r.ok) return setMsg({ ok: false, text: r.error });
        setMsg({ ok: true, text: "Snag added." });
        setDescription("");
        setLocation("");
      }
      router.refresh();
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
        <Msg m={msg} />
      </div>
    </div>
  );
}

/** Status buttons for one row; sending back from review asks for a reason. */
export function PunchStatusButtons({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  function go(to: PunchStatus, reason?: string) {
    setErr(null);
    start(async () => {
      const r = await transitionPunchItemAction({ id, to, reason });
      if (!r.ok) setErr(r.error);
      else router.refresh();
    });
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {status === "open" && <Button size="sm" variant="secondary" disabled={pending} onClick={() => go("in_progress")}>Start</Button>}
      {(status === "open" || status === "in_progress") && <Button size="sm" variant="secondary" disabled={pending} onClick={() => go("ready_for_review")}>Ready for review</Button>}
      {status === "in_progress" && <Button size="sm" variant="ghost" disabled={pending} onClick={() => go("open")}>Back to open</Button>}
      {status === "ready_for_review" && (
        <>
          <Button size="sm" variant="accent" disabled={pending} onClick={() => go("closed")}>Accept and close</Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => {
            const reason = window.prompt("Why is this sent back?");
            if (reason?.trim()) go("open", reason.trim());
          }}>Reject</Button>
        </>
      )}
      {status === "closed" && <Button size="sm" variant="ghost" disabled={pending} onClick={() => go("open")}>Reopen</Button>}
      {err && <span className="text-[11px] text-danger">{err}</span>}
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
    <Button size="sm" variant="ghost" disabled={pending} onClick={() => {
      if (!window.confirm("Delete this snag and its photos record?")) return;
      start(async () => {
        const r = await deletePunchItemAction(id);
        if (r.ok) router.push("/development-os/punch-list");
      });
    }}>Delete</Button>
  );
}

const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/heic"];

/** Before/after photo upload (same JSON/base64 bridge as the QA/QC uploader). */
export function PunchPhotoUpload({ itemId }: { itemId: string }) {
  const router = useRouter();
  const [kind, setKind] = useState<"before" | "after">("before");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setMsg(null);
    let done = 0;
    for (const file of Array.from(files)) {
      if (!ALLOWED.includes(file.type)) { setMsg({ ok: false, text: `${file.name}: unsupported type` }); continue; }
      if (file.size > 10 * 1024 * 1024) { setMsg({ ok: false, text: `${file.name}: over 10 MB` }); continue; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const res = await fetch("/api/development/punch/photos/upload", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ punchItemId: itemId, kind, fileName: file.name, mimeType: file.type, sizeBytes: file.size, fileBase64: btoa(bin) }),
      });
      const j = (await res.json()) as { error?: string; dryRun?: boolean };
      if (!res.ok) setMsg({ ok: false, text: j.error ?? "Upload failed" });
      else { done++; if (j.dryRun) setMsg({ ok: true, text: "Recorded, but photo storage is not configured here so the image itself was not saved." }); }
    }
    setBusy(false);
    if (ref.current) ref.current.value = "";
    if (done) { setMsg((m) => m ?? { ok: true, text: `${done} photo${done === 1 ? "" : "s"} added.` }); router.refresh(); }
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

"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  cloudPath,
  filterMarkups,
  ghostMarkups,
  isPinKind,
  screenToNorm,
  zoomAt,
  type Geometry,
  type MarkupKind,
  type View,
} from "@/lib/development/drawings/markup-pure";
import {
  createMarkupAction,
  deleteMarkupAction,
  raiseRfiFromMarkupAction,
  setMarkupStatusAction,
} from "@/lib/development/server/drawings/markup-actions";
import type { SheetMarkup, SheetRevision } from "@/lib/development/server/drawings/markup-queries";

type Tool = "select" | MarkupKind;
const TOOLS: Array<{ id: Tool; label: string }> = [
  { id: "select", label: "Pan" },
  { id: "comment", label: "Comment pin" },
  { id: "issue", label: "Issue pin" },
  { id: "rect", label: "Rectangle" },
  { id: "cloud", label: "Cloud" },
  { id: "arrow", label: "Arrow" },
  { id: "text", label: "Text" },
];
const KIND_LABEL: Record<string, string> = { comment: "Comment", issue: "Issue", rfi: "RFI", punch: "Punch", rect: "Rectangle", cloud: "Cloud", arrow: "Arrow", text: "Text" };
const DISCIPLINES = ["architectural", "structural", "mep", "finishes", "other"];

type Draft = { kind: MarkupKind; geometry: unknown };

export function SheetViewer(props: {
  imageUrl: string;
  drawingCode: string;
  revisions: SheetRevision[];
  currentRevisionId: string;
  markups: SheetMarkup[];
  currentUserId: string | null;
}) {
  const { imageUrl, revisions, currentRevisionId, markups, currentUserId, drawingCode } = props;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const vpRef = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState({ w: 800, h: 560 });
  const [aspect, setAspect] = useState(0.7);
  const [view, setView] = useState<View>({ scale: 1, tx: 0, ty: 0 });
  const [tool, setTool] = useState<Tool>("select");
  const [drag, setDrag] = useState<null | { mode: "pan" | "draw"; sx: number; sy: number; v0: View; n0?: { x: number; y: number } }>(null);
  const [rubber, setRubber] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftBody, setDraftBody] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [fStatus, setFStatus] = useState<"open" | "resolved" | "all">("open");
  const [fAuthor, setFAuthor] = useState("all");
  const [fKind, setFKind] = useState("all");
  const [showShapes, setShowShapes] = useState(true);
  const [showPins, setShowPins] = useState(true);
  const [showGhosts, setShowGhosts] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [rfiFor, setRfiFor] = useState<string | null>(null);
  const [rfiDisc, setRfiDisc] = useState("other");

  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setVp({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setVp({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Rendered (unzoomed) sheet size: fit to viewport width.
  const size = useMemo(() => ({ w: vp.w, h: vp.w * aspect }), [vp.w, aspect]);

  const current = useMemo(() => markups.filter((m) => m.revisionId === currentRevisionId), [markups, currentRevisionId]);
  const ghosts = useMemo(() => ghostMarkups(markups, currentRevisionId), [markups, currentRevisionId]);
  const authors = useMemo(() => {
    const s = new Map<string, string>();
    for (const m of markups) if (m.createdBy) s.set(m.createdBy, m.authorName ?? "Unknown");
    return [...s.entries()];
  }, [markups]);
  const visible = useMemo(() => filterMarkups(current, { status: fStatus, author: fAuthor, kind: fKind }), [current, fStatus, fAuthor, fKind]);

  const pointer = (e: React.PointerEvent | React.WheelEvent) => {
    const r = vpRef.current!.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  };

  const onWheel = (e: React.WheelEvent) => {
    const { px, py } = pointer(e);
    setView((v) => zoomAt(v, e.deltaY < 0 ? 1.15 : 1 / 1.15, px, py));
  };

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("[data-pin]")) return;
    const { px, py } = pointer(e);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (tool === "select") {
      setDrag({ mode: "pan", sx: px, sy: py, v0: view });
      return;
    }
    const n = screenToNorm(px, py, view, size);
    if (n.x < 0 || n.x > 1 || n.y < 0 || n.y > 1) return;
    if (isPinKind(tool) || tool === "text") {
      setDraft({ kind: tool as MarkupKind, geometry: { x: n.x, y: n.y } });
      setDraftBody("");
      return;
    }
    setDrag({ mode: "draw", sx: px, sy: py, v0: view, n0: n });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const { px, py } = pointer(e);
    if (drag.mode === "pan") {
      setView({ ...drag.v0, tx: drag.v0.tx + px - drag.sx, ty: drag.v0.ty + py - drag.sy });
      return;
    }
    const n = screenToNorm(px, py, view, size);
    const n0 = drag.n0!;
    if (tool === "arrow") setRubber({ kind: "arrow", geometry: { x1: n0.x, y1: n0.y, x2: n.x, y2: n.y } });
    else setRubber({ kind: tool as MarkupKind, geometry: { x: n0.x, y: n0.y, w: n.x - n0.x, h: n.y - n0.y } });
  };

  const onUp = () => {
    if (drag?.mode === "draw" && rubber) {
      setDraft(rubber);
      setDraftBody("");
    }
    setRubber(null);
    setDrag(null);
  };

  const run = useCallback(
    (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg?: string) => {
      startTransition(async () => {
        const r = await fn();
        setMsg(r.ok ? (okMsg ?? null) : (r.error ?? "Failed"));
        if (r.ok) router.refresh();
      });
    },
    [router],
  );

  const saveDraft = () => {
    if (!draft) return;
    const d = draft;
    run(async () => {
      const r = await createMarkupAction({ revisionId: currentRevisionId, page: 1, kind: d.kind, geometry: d.geometry, body: draftBody || null });
      if (r.ok) { setDraft(null); setDraftBody(""); }
      return r;
    });
  };

  const jumpTo = (m: SheetMarkup) => {
    setSelected(m.id);
    setView({ scale: 2, tx: vp.w / 2 - m.anchorX * size.w * 2, ty: vp.h / 2 - m.anchorY * size.h * 2 });
  };

  const renderShape = (m: SheetMarkup, ghost: boolean) => {
    const g = m.geometry as Geometry;
    const stroke = ghost ? "#9ca3af" : m.color;
    const common = {
      stroke, fill: "none", strokeWidth: selected === m.id ? 3 : 2, vectorEffect: "non-scaling-stroke" as const,
      strokeDasharray: ghost ? "6 4" : undefined, opacity: m.status === "resolved" ? 0.4 : 1,
    };
    if (g.type === "rect" && m.kind === "cloud")
      return <path key={m.id} d={cloudPath(g.x * size.w, g.y * size.h, g.w * size.w, g.h * size.h)} {...common} />;
    if (g.type === "rect")
      return <rect key={m.id} x={g.x * size.w} y={g.y * size.h} width={g.w * size.w} height={g.h * size.h} {...common} />;
    if (g.type === "arrow") {
      const x1 = g.x1 * size.w, y1 = g.y1 * size.h, x2 = g.x2 * size.w, y2 = g.y2 * size.h;
      const a = Math.atan2(y2 - y1, x2 - x1), L = 14;
      const hx = (t: number) => x2 - L * Math.cos(a + t), hy = (t: number) => y2 - L * Math.sin(a + t);
      return (
        <g key={m.id}>
          <path d={`M ${x1} ${y1} L ${x2} ${y2} M ${hx(0.4)} ${hy(0.4)} L ${x2} ${y2} L ${hx(-0.4)} ${hy(-0.4)}`} {...common} />
        </g>
      );
    }
    return null;
  };

  const shapeKinds = ["rect", "cloud", "arrow"];
  const rubberEl = rubber && rubber.kind !== "text" ? renderShape({ id: "rubber", kind: rubber.kind, geometry: normalizedRubber(rubber), color: "#2563eb", status: "open" } as SheetMarkup, false) : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4">
      <div>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <select className={selectCls + " !w-auto"} value={currentRevisionId} onChange={(e) => router.push(`/development-os/drawings/${encodeURIComponent(drawingCode)}/sheet?rev=${encodeURIComponent(revisions.find((r) => r.id === e.target.value)?.revisionLabel ?? "")}`)} aria-label="Revision">
            {revisions.map((r) => (<option key={r.id} value={r.id}>Rev {r.revisionLabel} · {r.status}</option>))}
          </select>
          {TOOLS.map((t) => (
            <Button key={t.id} size="sm" variant={tool === t.id ? "primary" : "secondary"} onClick={() => setTool(t.id)}>{t.label}</Button>
          ))}
          <Button size="sm" variant="secondary" onClick={() => setView((v) => zoomAt(v, 1.3, vp.w / 2, vp.h / 2))}>+</Button>
          <Button size="sm" variant="secondary" onClick={() => setView((v) => zoomAt(v, 1 / 1.3, vp.w / 2, vp.h / 2))}>−</Button>
          <Button size="sm" variant="secondary" onClick={() => setView({ scale: 1, tx: 0, ty: 0 })}>Fit</Button>
          <span className="text-[12px] text-ink-3">{Math.round(view.scale * 100)}%</span>
        </div>
        <div
          ref={vpRef}
          className="relative overflow-hidden border border-line-soft rounded bg-[#f4f4f5] select-none touch-none"
          style={{ height: 560, cursor: tool === "select" ? (drag ? "grabbing" : "grab") : "crosshair" }}
          onWheel={onWheel}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          data-testid="sheet-viewport"
        >
          <div style={{ position: "absolute", left: 0, top: 0, width: size.w, height: size.h, transformOrigin: "0 0", transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageUrl} alt={`${drawingCode} sheet`} draggable={false} style={{ width: "100%", height: "100%", display: "block" }}
              onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth) setAspect(i.naturalHeight / i.naturalWidth); }} />
            <svg width={size.w} height={size.h} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
              {showShapes && showGhosts && ghosts.filter((m) => m.page === 1 && shapeKinds.includes(m.kind)).map((m) => renderShape(m, true))}
              {showShapes && visible.filter((m) => shapeKinds.includes(m.kind)).map((m) => renderShape(m, false))}
              {rubberEl}
            </svg>
            {showShapes && [...visible, ...(showGhosts ? [] : [])].filter((m) => m.kind === "text").map((m) => (
              <div key={m.id} data-pin onClick={() => setSelected(m.id)} style={{ position: "absolute", left: `${m.anchorX * 100}%`, top: `${m.anchorY * 100}%`, transform: `scale(${1 / view.scale})`, transformOrigin: "0 0", color: m.color, fontSize: 13, fontWeight: 600, whiteSpace: "pre", cursor: "pointer", opacity: m.status === "resolved" ? 0.4 : 1, background: selected === m.id ? "#fef9c3" : undefined }}>{m.body}</div>
            ))}
            {showPins && showGhosts && ghosts.filter((m) => isPinKind(m.kind)).map((m) => (
              <Pin key={m.id} m={m} ghost scale={view.scale} selected={false} onClick={() => {}} />
            ))}
            {showPins && visible.filter((m) => isPinKind(m.kind)).map((m, i) => (
              <Pin key={m.id} m={m} scale={view.scale} selected={selected === m.id} n={i + 1} onClick={() => setSelected(m.id)} />
            ))}
          </div>
        </div>
        <p className="text-[12px] text-ink-3 mt-2">
          Scroll to zoom, drag to pan. Pick a tool, then click (pins, text) or drag (rectangle, cloud, arrow) on the sheet. Positions are stored relative to the sheet, so they stay put at any zoom.
        </p>
      </div>

      <aside className="space-y-3">
        {draft && (
          <div className="card p-3 space-y-2">
            <div className="label">New {KIND_LABEL[draft.kind]?.toLowerCase()}</div>
            <textarea className={textareaCls} rows={3} autoFocus value={draftBody} onChange={(e) => setDraftBody(e.target.value)} placeholder={draft.kind === "text" ? "Text on the sheet" : "Describe it (optional)"} />
            <div className="flex gap-2">
              <Button size="sm" onClick={saveDraft} disabled={pending || (draft.kind === "text" && !draftBody.trim())}>Save</Button>
              <Button size="sm" variant="secondary" onClick={() => setDraft(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {msg && <div className="text-[12px] text-danger">{msg}</div>}

        <div className="card p-3 space-y-2">
          <div className="label">Filters and layers</div>
          <div className="grid grid-cols-3 gap-2">
            <select className={selectCls} value={fStatus} onChange={(e) => setFStatus(e.target.value as typeof fStatus)} aria-label="Status"><option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option></select>
            <select className={selectCls} value={fAuthor} onChange={(e) => setFAuthor(e.target.value)} aria-label="Author"><option value="all">Anyone</option>{authors.map(([id, n]) => (<option key={id} value={id}>{n}</option>))}</select>
            <select className={selectCls} value={fKind} onChange={(e) => setFKind(e.target.value)} aria-label="Type"><option value="all">All types</option>{Object.entries(KIND_LABEL).map(([k, l]) => (<option key={k} value={k}>{l}</option>))}</select>
          </div>
          <div className="flex flex-wrap gap-3 text-[12px]">
            <label><input type="checkbox" checked={showPins} onChange={(e) => setShowPins(e.target.checked)} /> Pins</label>
            <label><input type="checkbox" checked={showShapes} onChange={(e) => setShowShapes(e.target.checked)} /> Shapes and text</label>
            <label><input type="checkbox" checked={showGhosts} onChange={(e) => setShowGhosts(e.target.checked)} /> Previous revisions ({ghosts.length})</label>
          </div>
        </div>

        <div className="card p-3">
          <div className="label mb-2">Markups ({visible.length})</div>
          {visible.length === 0 ? (
            <p className="text-[13px] text-ink-3">{current.length === 0 ? "No markups on this revision yet." : "Nothing matches these filters."}</p>
          ) : (
            <ul className="space-y-2">
              {visible.map((m, i) => (
                <li key={m.id} className={`rounded border p-2 text-[13px] ${selected === m.id ? "border-ink" : "border-line-soft"}`}>
                  <div className="flex items-center gap-2 cursor-pointer" onClick={() => jumpTo(m)}>
                    <span className="inline-block w-3 h-3 rounded-full shrink-0" style={{ background: m.color }} />
                    <span className="font-medium">{isPinKind(m.kind) ? `#${i + 1} ` : ""}{KIND_LABEL[m.kind] ?? m.kind}</span>
                    <HandoffBadge tone={m.status === "open" ? "warn" : "ok"}>{m.status}</HandoffBadge>
                    {m.linkedEntityType === "rfi" && <HandoffBadge tone="info">{m.linkedLabel ?? "RFI"}</HandoffBadge>}
                    {m.linkedEntityType === "punch_item" && <HandoffBadge tone="info">Punch</HandoffBadge>}
                  </div>
                  {m.body && <p className="mt-1 whitespace-pre-wrap">{m.body}</p>}
                  <div className="text-[11px] text-ink-3 mt-1">{m.authorName ?? "Unknown"} · {m.createdAt.slice(0, 10)}</div>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => setMarkupStatusAction({ id: m.id, status: m.status === "open" ? "resolved" : "open" }))}>{m.status === "open" ? "Resolve" : "Reopen"}</Button>
                    {m.status === "open" && m.linkedEntityType !== "rfi" && (m.kind === "comment" || m.kind === "issue") && (
                      <Button size="sm" variant="secondary" disabled={pending} onClick={() => setRfiFor(rfiFor === m.id ? null : m.id)}>Raise RFI</Button>
                    )}
                    {m.createdBy === currentUserId && <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => deleteMarkupAction({ id: m.id }))}>Delete</Button>}
                  </div>
                  {rfiFor === m.id && (
                    <div className="flex gap-2 mt-2 items-center">
                      <select className={selectCls} value={rfiDisc} onChange={(e) => setRfiDisc(e.target.value)} aria-label="Discipline">{DISCIPLINES.map((d) => (<option key={d} value={d}>{d}</option>))}</select>
                      <Button size="sm" disabled={pending} onClick={() => run(async () => { const r = await raiseRfiFromMarkupAction({ id: m.id, discipline: rfiDisc, priority: "medium" }); if (r.ok) setRfiFor(null); return r; }, "RFI created")}>Create</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {ghosts.length > 0 && (
          <div className="card p-3">
            <div className="label mb-2">Open on previous revisions ({ghosts.length})</div>
            <ul className="space-y-1.5 text-[13px]">
              {ghosts.map((m) => (
                <li key={m.id} className="flex items-start gap-2">
                  <span className="inline-block w-3 h-3 rounded-full mt-1 shrink-0 bg-[#9ca3af]" />
                  <span className="flex-1">
                    <span className="text-ink-3">Rev {m.revisionLabel} · {KIND_LABEL[m.kind] ?? m.kind}</span>
                    {m.body ? ` — ${m.body}` : ""}
                  </span>
                  <a className="underline text-[12px]" href={`/development-os/drawings/${encodeURIComponent(drawingCode)}/sheet?rev=${encodeURIComponent(m.revisionLabel)}`}>View</a>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-ink-3 mt-2">Shown as read-only grey ghosts on this sheet. Resolve them on their own revision.</p>
          </div>
        )}
      </aside>
    </div>
  );
}

function normalizedRubber(d: Draft): Geometry {
  const g = d.geometry as Record<string, number>;
  if (d.kind === "arrow") return { type: "arrow", x1: g.x1, y1: g.y1, x2: g.x2, y2: g.y2 };
  return { type: "rect", x: Math.min(g.x, g.x + g.w), y: Math.min(g.y, g.y + g.h), w: Math.abs(g.w), h: Math.abs(g.h) };
}

function Pin({ m, scale, selected, onClick, ghost, n }: { m: SheetMarkup; scale: number; selected: boolean; onClick: () => void; ghost?: boolean; n?: number }) {
  return (
    <div
      data-pin
      onClick={onClick}
      title={m.body ?? KIND_LABEL[m.kind]}
      style={{
        position: "absolute", left: `${m.anchorX * 100}%`, top: `${m.anchorY * 100}%`,
        transform: `translate(-50%, -100%) scale(${1 / scale})`, transformOrigin: "50% 100%",
        width: 22, height: 22, borderRadius: "50% 50% 50% 0", rotate: "-45deg",
        background: ghost ? "#9ca3af" : m.color, opacity: ghost ? 0.55 : m.status === "resolved" ? 0.4 : 1,
        border: selected ? "2px solid #111" : "2px solid #fff", cursor: ghost ? "default" : "pointer",
        display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: ghost ? "none" : "auto",
      }}
    >
      <span style={{ rotate: "45deg", color: "#fff", fontSize: 10, fontWeight: 700 }}>{ghost ? "" : (m.kind === "issue" ? "!" : m.kind === "rfi" ? "R" : (n ?? ""))}</span>
    </div>
  );
}

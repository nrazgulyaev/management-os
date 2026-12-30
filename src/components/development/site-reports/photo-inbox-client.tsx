"use client";

import { askConfirm } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { selectCls } from "@/components/admin/form-shell";
import {
  attachInboxPhotoToPunchItemAction,
  attachInboxPhotoToSiteReportAction,
  discardInboxPhotoAction,
} from "@/lib/development/server/photos/photo-actions";
import type { AttachOptions, InboxPhoto } from "@/lib/development/server/photos/photo-queries";

export function PhotoInboxClient({ photos, options }: { photos: InboxPhoto[]; options: AttachOptions }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [report, setReport] = useState<Record<string, string>>({});
  const [punch, setPunch] = useState<Record<string, string>>({});

  const run = (id: string, fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg((m) => ({ ...m, [id]: r.ok ? "" : (r.error ?? "Failed") }));
      if (r.ok) router.refresh();
    });

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
      {photos.map((p) => {
        const reps = options.reports.filter((r) => r.projectId === p.projectId);
        const snags = options.punchItems.filter((r) => r.projectId === p.projectId);
        return (
          <div key={p.id} className="card p-3 space-y-2">
            {p.url ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
              <img src={p.url} alt={p.caption ?? "Site photo"} className="w-full h-48 object-cover rounded border border-line-soft" />
            ) : (
              <div className="w-full h-48 rounded border border-line-soft flex items-center justify-center text-[12px] text-ink-3">Preview unavailable</div>
            )}
            <div className="text-[13px]">
              <div className="font-medium">{p.projectName}{p.unitName ? ` · ${p.unitName}` : ""}</div>
              {p.location && <div className="text-ink-2">{p.location}</div>}
              {p.caption && <div className="text-ink-2 whitespace-pre-wrap">{p.caption}</div>}
              <div className="text-[11px] text-ink-3">{p.uploaderName ?? "Unknown"} · {(p.takenAt ?? p.createdAt).slice(0, 16).replace("T", " ")}</div>
            </div>
            <div className="flex gap-2 items-center">
              <select className={selectCls} value={report[p.id] ?? ""} onChange={(e) => setReport((s) => ({ ...s, [p.id]: e.target.value }))} aria-label="Site report">
                <option value="">{reps.length ? "Site report…" : "No open reports"}</option>
                {reps.map((r) => (<option key={r.id} value={r.id}>{r.label}</option>))}
              </select>
              <Button size="sm" variant="secondary" disabled={pending || !report[p.id]} onClick={() => run(p.id, () => attachInboxPhotoToSiteReportAction({ id: p.id, siteReportId: report[p.id] }))}>Attach</Button>
            </div>
            <div className="flex gap-2 items-center">
              <select className={selectCls} value={punch[p.id] ?? ""} onChange={(e) => setPunch((s) => ({ ...s, [p.id]: e.target.value }))} aria-label="Punch item">
                <option value="">{snags.length ? "Punch item…" : "No open snags"}</option>
                {snags.map((r) => (<option key={r.id} value={r.id}>{r.label}</option>))}
              </select>
              <Button size="sm" variant="secondary" disabled={pending || !punch[p.id]} onClick={() => run(p.id, () => attachInboxPhotoToPunchItemAction({ id: p.id, punchItemId: punch[p.id] }))}>Attach</Button>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-danger">{msg[p.id]}</span>
              <Button size="sm" variant="secondary" disabled={pending} onClick={async () => { if ((await askConfirm("Delete this photo?", "Delete", { danger: true }))) run(p.id, () => discardInboxPhotoAction({ id: p.id })); }}>Delete</Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

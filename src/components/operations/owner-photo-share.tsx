"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { setOwnerPhotosAction } from "@/features/operations/owner-photo-actions";

export interface OwnerPhotoChoice {
  id: string;
  name: string;
  url: string | null;
  shared: boolean;
}

export function OwnerPhotoShare({ taskId, photos }: { taskId: string; photos: OwnerPhotoChoice[] }) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const chosen = photos.filter((p) => picked.includes(p.id));

  const run = (shared: boolean) =>
    start(async () => {
      setError(null);
      const attachmentIds = chosen.filter((p) => p.shared !== shared).map((p) => p.id);
      const res = await setOwnerPhotosAction({ taskId, attachmentIds, shared }).catch(() => ({ ok: false, error: "That did not work. Try again." }));
      if (!res.ok) return setError(res.error ?? "That did not work. Try again.");
      setPicked([]);
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-ink-tertiary">Look at each photo first. The owner of the villa sees only the ones you share: no names and no notes.</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {photos.map((p) => (
          <label key={p.id} className="flex flex-col gap-1 rounded-md border border-line-soft bg-surface p-2">
            {p.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.url} alt={p.name} className="aspect-square w-full object-cover rounded-sm" />
            ) : (
              <span className="aspect-square flex items-center justify-center bg-muted text-xs text-ink-tertiary">Preview not available</span>
            )}
            <span className="flex min-h-11 items-center gap-2 text-[13px]">
              <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.id] : x.filter((i) => i !== p.id)))} />
              {p.shared ? "✓ Shared with owner" : "Not shared"}
            </span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-accent btn-sm min-h-11" disabled={busy || !chosen.some((p) => !p.shared)} onClick={() => run(true)}>
          Share with owner
        </button>
        <button type="button" className="btn btn-secondary btn-sm min-h-11" disabled={busy || !chosen.some((p) => p.shared)} onClick={() => run(false)}>
          Take back
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

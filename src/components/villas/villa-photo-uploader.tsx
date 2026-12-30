"use client";

import { useRef, useState, useTransition } from "react";
import { Problem } from "@/components/finance/finance-form";
import { askConfirm } from "@/components/ui/ask";
import { deleteVillaPhotoAction, uploadVillaPhotoAction } from "@/features/villas/photo-actions";

interface Photo {
  id: string;
  url: string;
  caption: string | null;
}

const ACCEPT = ["image/jpeg", "image/png", "image/webp"];

/** Photos of a villa. The first one is the villa's face everywhere, so it is drawn largest. */
export function VillaPhotoUploader({ villaId, photos: initial }: { villaId: string; photos: Photo[] }) {
  const [photos, setPhotos] = useState<Photo[]>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  function add(files: File[]) {
    setError(null);
    if (files.some((f) => !ACCEPT.includes(f.type))) return setError("Only JPEG, PNG or WEBP photos.");
    if (files.some((f) => f.size > 10 * 1024 * 1024)) return setError("A photo can be up to 10 MB.");
    start(async () => {
      let first = photos.length === 0;
      for (const file of files) {
        const fd = new FormData();
        fd.set("villaId", villaId);
        fd.set("file", file);
        fd.set("kind", first ? "hero" : "gallery");
        const res = await uploadVillaPhotoAction(fd).catch(() => ({ ok: false as const, error: "The photo was not saved. Try again." }));
        if (!res.ok) {
          setError(res.error ?? "The photo was not saved. Try again.");
          break;
        }
        first = false;
        if ("photoId" in res && res.photoId && res.url) {
          const added = { id: res.photoId, url: res.url, caption: null };
          setPhotos((p) => [...p, added]);
        }
      }
      if (input.current) input.current.value = "";
    });
  }

  async function remove(id: string) {
    if (!(await askConfirm("Delete this photo? Owners and guests stop seeing it.", "Delete", { danger: true }))) return;
    start(async () => {
      const fd = new FormData();
      fd.set("photoId", id);
      const res = await deleteVillaPhotoAction(fd).catch(() => ({ ok: false as const, error: null }));
      if (res.ok) setPhotos((p) => p.filter((x) => x.id !== id));
      else setError(res.error ?? "The photo was not deleted. Try again.");
    });
  }

  return (
    <section className="work-card">
      <div className="head">
        <h2>Photos</h2>
        {photos.length > 0 && <span className="n">{photos.length}</span>}
        <p>The first one stands on the villa&apos;s card and in the owner&apos;s cabinet</p>
        <div className="aside">
          <button type="button" className="btn" disabled={pending} onClick={() => input.current?.click()}>
            {pending ? "Saving…" : "Add photos"}
          </button>
          <input ref={input} type="file" multiple hidden accept={ACCEPT.join(",")} aria-label="Photos of the villa" onChange={(e) => e.target.files?.length && add([...e.target.files])} />
        </div>
      </div>
      <Problem>{error}</Problem>
      {photos.length === 0 ? (
        <p className="case-none">No photos yet. JPEG, PNG or WEBP, up to 10 MB each.</p>
      ) : (
        <ul className="villa-pics">
          {photos.map((p) => (
            <li key={p.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={p.caption ?? "The villa"} loading="lazy" />
              <button type="button" className="btn btn-sm" disabled={pending} onClick={() => remove(p.id)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

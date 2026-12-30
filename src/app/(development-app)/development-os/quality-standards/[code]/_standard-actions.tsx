"use client";

/**
 * PROD-6 (F2) — quality standards were create-only: no edit, no retire, no
 * way to attach the acceptable / unacceptable reference photos the schema
 * has columns for. This island mounts all three.
 */

import { askConfirm } from "@/components/ui/ask";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Upload, X } from "lucide-react";
import { EntityFormModal, type EntityFormField } from "@/components/ui/primitives";
import {
  setQualityStandardActive,
  updateQualityStandard,
} from "@/lib/development/server/quality-standards/quality-standard-actions";
import {
  completeQualityStandardPhotoUploadAction,
  removeQualityStandardPhotoAction,
} from "@/lib/development/server/knowledge-base/kb-file-actions";
import { uploadKbFile } from "@/components/development/knowledge-base/kb-upload";
import { KB_UPLOAD_RULES } from "@/lib/development/knowledge-base/kb-upload-rules";
import { errorText } from "@/lib/errors/user-error-pure";

interface StandardShape {
  id: string;
  title: string;
  description: string | null;
  category: string;
  acceptanceCriteria: string;
  measurementMethod: string | null;
  notes: string | null;
  isActive: boolean;
}

export function QualityStandardActions({ standard }: { standard: StandardShape }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const fields: EntityFormField<Record<string, unknown>>[] = [
    { name: "title", label: "Title", required: true, span: 2 },
    { name: "category", label: "Category", required: true },
    { name: "measurementMethod", label: "Measurement method" },
    { name: "description", label: "Description", type: "textarea", span: 2 },
    { name: "acceptanceCriteria", label: "Acceptance criteria", type: "textarea", required: true, span: 2 },
    { name: "notes", label: "Notes", type: "textarea", span: 2 },
  ];

  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
        <Pencil className="w-4 h-4" strokeWidth={1.75} />
        Edit
      </button>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={pending}
        onClick={async () => {
          if (standard.isActive && !(await askConfirm("Retire this standard? It stays on past inspections but is hidden from the list.", "Retire"))) return;
          setError(null);
          startTransition(async () => {
            const r = await setQualityStandardActive({ id: standard.id, isActive: !standard.isActive });
            if (!r.ok) setError(r.error);
            else router.refresh();
          });
        }}
      >
        {standard.isActive ? "Retire" : "Restore"}
      </button>
      {error && <span role="alert" className="text-xs text-danger">{error}</span>}
      <EntityFormModal
        open={open}
        onOpenChange={setOpen}
        title="Edit quality standard"
        description="The standard code stays the same — inspections reference it."
        fields={fields}
        width="lg"
        initialValues={{
          title: standard.title,
          category: standard.category,
          measurementMethod: standard.measurementMethod ?? "",
          description: standard.description ?? "",
          acceptanceCriteria: standard.acceptanceCriteria,
          notes: standard.notes ?? "",
        }}
        submitLabel="Save"
        onSubmit={async (v) => {
          const r = await updateQualityStandard({
            id: standard.id,
            title: String(v.title ?? ""),
            category: String(v.category ?? ""),
            measurementMethod: String(v.measurementMethod ?? "") || null,
            description: String(v.description ?? "") || null,
            acceptanceCriteria: String(v.acceptanceCriteria ?? ""),
            notes: String(v.notes ?? "") || null,
          });
          if (!r.ok) throw new Error(r.error);
          router.refresh();
        }}
      />
    </>
  );
}

export interface PhotoTile {
  documentId: string;
  url: string | null;
  fileName: string | null;
}

export function ReferencePhotos({
  standardId,
  kind,
  photos,
}: {
  standardId: string;
  kind: "acceptable" | "unacceptable";
  photos: PhotoTile[];
}) {
  const router = useRouter();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function onFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const uploaded = await uploadKbFile("quality_standard", standardId, file, setProgress);
        const r = await completeQualityStandardPhotoUploadAction({ standardId, kind, file: uploaded });
        if (!r.ok) throw new Error(r.error);
      }
      router.refresh();
    } catch (e) {
      setError(errorText(e, "Upload failed."));
    } finally {
      setBusy(false);
      setProgress(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-2" data-testid={`qs-photos-${kind}`}>
      {photos.length === 0 ? (
        <p className="text-xs text-ink-tertiary">No reference photos.</p>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {photos.map((p) => (
            <li key={p.documentId} className="relative group">
              {p.url ? (
                <a href={p.url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL */}
                  <img src={p.url} alt={p.fileName ?? "Reference photo"} className="h-24 w-full rounded object-cover border border-line-soft" />
                </a>
              ) : (
                <div className="h-24 rounded border border-line-soft bg-muted text-[11px] text-ink-tertiary flex items-center justify-center">
                  Unavailable
                </div>
              )}
              <button
                type="button"
                aria-label="Remove photo"
                disabled={busy}
                onClick={async () => {
                  if (!(await askConfirm("Remove this reference photo?", "Remove", { danger: true }))) return;
                  setBusy(true);
                  const r = await removeQualityStandardPhotoAction({ standardId, documentId: p.documentId });
                  setBusy(false);
                  if (!r.ok) setError(r.error);
                  else router.refresh();
                }}
                className="absolute right-1 top-1 rounded-full bg-surface/90 p-1 opacity-0 group-hover:opacity-100 focus:opacity-100"
              >
                <X className="w-3 h-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={KB_UPLOAD_RULES.quality_standard.accept}
          className="hidden"
          onChange={(e) => onFiles(e.target.files)}
        />
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" strokeWidth={1.75} />}
          {busy && progress !== null ? `Uploading ${progress}%` : "Add photos"}
        </button>
        {error && <span role="alert" className="text-xs text-danger">{error}</span>}
      </div>
    </div>
  );
}

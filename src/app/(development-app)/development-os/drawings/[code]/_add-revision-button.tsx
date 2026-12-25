"use client";

/**
 * "Add revision" on the drawing detail page.
 *
 * PROD-6: the dialog used to ask for a pasted `documents.id` UUID of an
 * "already-uploaded" file although nothing in Dev OS could upload one. It now
 * takes the drawing file itself (PDF / image, up to 50 MB), uploads it
 * straight to storage and creates the draft revision pointing at it.
 */

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Upload, X } from "lucide-react";
import { completeDrawingRevisionUploadAction } from "@/lib/development/server/knowledge-base/kb-file-actions";
import { uploadKbFile } from "@/components/development/knowledge-base/kb-upload";
import { KB_UPLOAD_RULES } from "@/lib/development/knowledge-base/kb-upload-rules";
import { errorText } from "@/lib/errors/user-error-pure";

interface AddRevisionButtonProps {
  drawingId: string;
}

const inputCls =
  "w-full px-3 py-2 rounded-sm border border-line-soft bg-surface text-ink text-sm focus:outline-2 focus:outline-accent";

export function AddRevisionButton({ drawingId }: AddRevisionButtonProps) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [file, setFile] = React.useState<File | null>(null);

  function reset() {
    setBusy(false);
    setProgress(null);
    setError(null);
    setFile(null);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const revisionLabel = String(form.get("revisionLabel") ?? "").trim();
    if (!revisionLabel) return setError("Revision label is required.");
    if (!file) return setError("Choose the drawing file.");
    setBusy(true);
    setError(null);
    try {
      const uploaded = await uploadKbFile("drawing", drawingId, file, setProgress);
      const res = await completeDrawingRevisionUploadAction({
        drawingId,
        revisionLabel,
        revisionDate: String(form.get("revisionDate") ?? ""),
        revisionReason: String(form.get("revisionReason") ?? "") || null,
        file: uploaded,
      });
      if (!res.ok) throw new Error(res.error);
      setOpen(false);
      reset();
      router.refresh();
    } catch (err) {
      setError(errorText(err, "Upload failed."));
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (!next) reset();
      }}
    >
      <Dialog.Trigger asChild>
        <button type="button" className="btn btn-secondary btn-sm">
          <Plus className="w-4 h-4" strokeWidth={1.75} />
          Add revision
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-accent/40 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-full max-w-lg rounded-3xl bg-surface shadow-[var(--shadow-floating)] flex flex-col max-h-[90vh]">
          <header className="flex items-start justify-between gap-2 px-5 py-4 border-b border-line-soft">
            <div>
              <Dialog.Title className="text-base font-medium text-ink">Add revision</Dialog.Title>
              <Dialog.Description className="text-xs text-ink-tertiary mt-0.5">
                Upload the drawing file. The revision starts as a draft — move it through review from the revisions table.
              </Dialog.Description>
            </div>
            <Dialog.Close className="text-ink-tertiary hover:text-ink rounded-sm p-1 disabled:opacity-50" disabled={busy} aria-label="Close">
              <X className="w-4 h-4" />
            </Dialog.Close>
          </header>
          <form onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0" noValidate data-testid="drawing-add-revision-form">
            <div className="flex-1 overflow-y-auto px-5 py-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-secondary">
                Revision label *
                <input name="revisionLabel" required placeholder="A, B, 01, …" className={inputCls} disabled={busy} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-secondary">
                Revision date
                <input name="revisionDate" type="date" className={inputCls} disabled={busy} />
                <span className="font-normal text-ink-tertiary">Defaults to today.</span>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-ink-secondary">
                Drawing file *
                <span className="flex items-center gap-2 rounded-sm border border-dashed border-line-soft px-3 py-3 text-sm font-normal text-ink">
                  <Upload className="w-4 h-4 text-ink-tertiary" />
                  <input
                    type="file"
                    accept={KB_UPLOAD_RULES.drawing.accept}
                    disabled={busy}
                    onChange={(ev) => {
                      setFile(ev.target.files?.[0] ?? null);
                      setError(null);
                    }}
                    className="text-sm"
                    data-testid="drawing-revision-file"
                  />
                </span>
                <span className="font-normal text-ink-tertiary">{KB_UPLOAD_RULES.drawing.label}.</span>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-ink-secondary">
                Revision reason
                <textarea name="revisionReason" rows={3} placeholder="What changed in this revision?" className={inputCls} disabled={busy} />
              </label>
              {progress !== null && (
                <div className="col-span-2 text-xs text-ink-tertiary">
                  Uploading… {progress}%
                  <div className="mt-1 h-1.5 rounded bg-muted">
                    <div className="h-1.5 rounded bg-accent" style={{ width: `${progress}%` }} />
                  </div>
                </div>
              )}
              {error && (
                <div role="alert" className="col-span-2 text-sm text-danger bg-danger-weak/40 rounded-sm px-3 py-2">
                  {error}
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-line-soft bg-muted/30">
              <Dialog.Close asChild>
                <button type="button" disabled={busy} className="inline-flex items-center px-4 py-2 rounded-sm text-sm font-medium border border-line-soft bg-surface text-ink hover:bg-muted disabled:opacity-50">
                  Cancel
                </button>
              </Dialog.Close>
              <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm text-sm font-medium bg-accent text-ink-inverse hover:bg-accent/90 disabled:opacity-50">
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Upload revision
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

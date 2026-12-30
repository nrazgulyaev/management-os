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
import { popHost } from "@/components/ui/pop-host";
import { useRouter } from "next/navigation";
import { Loader2, Plus, X } from "lucide-react";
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
      <Dialog.Portal container={popHost()}>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content className="modal md">
          <header className="modal-head">
            <div className="body">
              <Dialog.Title asChild>
                <h3>Add revision</h3>
              </Dialog.Title>
              <Dialog.Description asChild>
                <p className="sub">Upload the drawing file. The revision starts as a draft: move it through review from the revisions table.</p>
              </Dialog.Description>
            </div>
            <Dialog.Close className="close" disabled={busy} aria-label="Close">
              <X aria-hidden />
            </Dialog.Close>
          </header>
          <form onSubmit={onSubmit} noValidate data-testid="drawing-add-revision-form">
            <div className="modal-body grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-5">
              <label className="flex flex-col gap-2 text-sm font-medium text-ink-secondary">
                Revision label *
                <input name="revisionLabel" required placeholder="A, B, 01, …" className={inputCls} disabled={busy} />
              </label>
              <label className="flex flex-col gap-2 text-sm font-medium text-ink-secondary">
                Revision date
                <input name="revisionDate" type="date" className={inputCls} disabled={busy} />
                <span className="font-normal text-ink-tertiary">Defaults to today.</span>
              </label>
              <label className="md:col-span-2 flex flex-col gap-2 text-sm font-medium text-ink-secondary">
                Drawing file *
                <input
                    type="file"
                    accept={KB_UPLOAD_RULES.drawing.accept}
                    disabled={busy}
                    onChange={(ev) => {
                      setFile(ev.target.files?.[0] ?? null);
                      setError(null);
                    }}
                                        data-testid="drawing-revision-file"
                  />
                <span className="font-normal text-ink-tertiary">{KB_UPLOAD_RULES.drawing.label}.</span>
              </label>
              <label className="md:col-span-2 flex flex-col gap-2 text-sm font-medium text-ink-secondary">
                Revision reason
                <textarea name="revisionReason" rows={3} placeholder="What changed in this revision?" className={inputCls} disabled={busy} />
              </label>
              {progress !== null && (
                <div className="md:col-span-2 text-xs text-ink-tertiary">
                  Uploading… {progress}%
                  <div className="mt-1 h-1.5 rounded bg-muted">
                    <div className="h-1.5 rounded bg-accent" style={{ width: `${progress}%` }} />
                  </div>
                </div>
              )}
              {error && (
                <div role="alert" className="md:col-span-2 pop-problem">
                  {error}
                </div>
              )}
            </div>
            <div className="modal-foot">
              <Dialog.Close asChild>
                <button type="button" disabled={busy} className="btn btn-secondary">
                  Cancel
                </button>
              </Dialog.Close>
              <button type="submit" disabled={busy} className="btn btn-primary">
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

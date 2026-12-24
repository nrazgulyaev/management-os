"use client";

/**
 * Project Documents tab — lists documents indexed against this project and an
 * attach control. Choosing a file uploads it straight to Supabase Storage
 * (signed upload, up to 50 MB) and indexes it against the project; with no
 * file, a reference-only document is recorded. Each row with a file has an
 * Open link (org-scoped signed-URL redirect).
 */

import { humanize, showDate } from "@/lib/display";
import * as React from "react";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { HandoffBadge } from "@/components/dashboard/primitives";
import {
  createProjectDocumentAction,
  archiveProjectDocumentAction,
} from "./_document-actions";
import { completeProjectDocumentUploadAction } from "@/lib/development/server/documents/project-file-actions";
import { uploadKbFile } from "@/components/development/knowledge-base/kb-upload";
import { KB_UPLOAD_RULES } from "@/lib/development/knowledge-base/kb-upload-rules";
import type { ProjectDocumentRow } from "@/lib/development/server/documents/project-documents-queries";
import { errorText } from "@/lib/errors/user-error-pure";

const DOCUMENT_TYPES = [
  "contract",
  "invoice",
  "receipt",
  "photo",
  "statement",
  "kyc",
  "certificate",
  "guide",
  "policy",
  "other",
] as const;

const VISIBILITIES = ["internal", "owner", "guest", "public"] as const;

const TYPE_TONE: Record<string, "info" | "ok" | "warn" | "soft"> = {
  contract: "info",
  certificate: "ok",
  policy: "warn",
};

export function ProjectDocumentsTab({
  projectId,
  slug,
  documents,
}: {
  projectId: string;
  slug: string;
  documents: ProjectDocumentRow[];
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const [title, setTitle] = React.useState("");
  const [documentType, setDocumentType] =
    React.useState<(typeof DOCUMENT_TYPES)[number]>("contract");
  const [visibility, setVisibility] =
    React.useState<(typeof VISIBILITIES)[number]>("internal");
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [progress, setProgress] = React.useState<number | null>(null);
  const uploadRules = KB_UPLOAD_RULES.project_document;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError("A title is required.");
      return;
    }
    const file = fileRef.current?.files?.[0];
    start(async () => {
      try {
        let res: { ok: true } | { ok: false; error: string };
        if (file) {
          setProgress(0);
          const uploaded = await uploadKbFile("project_document", projectId, file, setProgress);
          res = await completeProjectDocumentUploadAction({
            projectId,
            slug,
            title: title.trim(),
            documentType,
            visibility,
            file: uploaded,
          });
        } else {
          // No file: record a reference-only document (e.g. original kept offline).
          res = await createProjectDocumentAction({
            projectId,
            slug,
            title: title.trim(),
            documentType,
            visibility,
          });
        }
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setTitle("");
        if (fileRef.current) fileRef.current.value = "";
        setOpen(false);
        router.refresh();
      } catch (err) {
        setError(errorText(err, "Upload failed."));
      } finally {
        setProgress(null);
      }
    });
  }

  function archive(documentId: string) {
    setError(null);
    start(async () => {
      const res = await archiveProjectDocumentAction({ documentId, slug });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        {open ? (
          <form
            onSubmit={submit}
            className="rounded border border-line-soft bg-surface p-3 space-y-3 max-w-2xl"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="block text-sm md:col-span-2">
                <span className="text-ink-secondary">Title</span>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Main construction contract — Cluster A"
                  className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
                  required
                />
              </label>
              <label className="block text-sm">
                <span className="text-ink-secondary">Type</span>
                <select
                  value={documentType}
                  onChange={(e) =>
                    setDocumentType(
                      e.target.value as (typeof DOCUMENT_TYPES)[number],
                    )
                  }
                  className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
                >
                  {DOCUMENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="text-ink-secondary">Visibility</span>
                <select
                  value={visibility}
                  onChange={(e) =>
                    setVisibility(e.target.value as (typeof VISIBILITIES)[number])
                  }
                  className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
                >
                  {VISIBILITIES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block text-sm">
              <span className="text-ink-secondary">File</span>
              <input
                ref={fileRef}
                type="file"
                accept={uploadRules.accept}
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (picked && !title.trim()) {
                    setTitle(picked.name.replace(/\.[^.]+$/, ""));
                  }
                }}
                className="mt-1 block w-full text-sm"
              />
              <span className="mt-1 block text-[11px] text-ink-tertiary">
                {uploadRules.label}. Leave empty to record a reference only
                (e.g. the original is kept offline).
              </span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={pending}
                className="btn btn-dark btn-sm"
              >
                {progress !== null
                  ? `Uploading… ${progress}%`
                  : pending
                    ? "Saving…"
                    : "Save document"}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setOpen(false);
                  setError(null);
                }}
                className="btn btn-secondary btn-sm"
              >
                Cancel
              </button>
              {error && <span className="text-xs text-danger">{error}</span>}
            </div>
          </form>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="btn btn-dark btn-sm"
            >
              Attach document
            </button>
            {error && <span className="text-xs text-danger">{error}</span>}
          </div>
        )}
      </div>

      {documents.length === 0 ? (
        <EmptyState
          title="No documents indexed against this project"
          description="Attach a contract, permit, drawing, or certificate. Documents indexed here are scoped to this project."
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Title</TH>
              <TH>Type</TH>
              <TH>Visibility</TH>
              <TH>File</TH>
              <TH>Added</TH>
              <TH>Status</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {documents.map((d) => (
              <TR key={d.id}>
                <TD className="text-sm">{d.title}</TD>
                <TD>
                  <HandoffBadge tone={TYPE_TONE[d.documentType] ?? "soft"}>
                    {humanize(d.documentType)}
                  </HandoffBadge>
                </TD>
                <TD className="text-xs">{humanize(d.visibility)}</TD>
                <TD className="text-xs font-mono">
                  {d.storagePath ? (
                    <a
                      href={`/api/documents/${d.id}/download`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      {d.fileName ?? "Open"}
                    </a>
                  ) : (
                    (d.fileName ?? "—")
                  )}
                </TD>
                <TD className="text-xs">{showDate(d.createdAt)}</TD>
                <TD>
                  <HandoffBadge tone={d.status === "active" ? "ok" : "soft"}>
                    {humanize(d.status)}
                  </HandoffBadge>
                </TD>
                <TD>
                  {d.status === "active" && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => archive(d.id)}
                      className="text-[11px] px-2 py-0.5 rounded border border-line-soft bg-surface hover:bg-muted/50 disabled:opacity-50"
                    >
                      Archive
                    </button>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </div>
  );
}

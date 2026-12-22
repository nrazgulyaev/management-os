"use client";

/**
 * Permit detail controls — status transition (with received/expiry dates +
 * optional rejection reason) and a document-attach control (real file upload,
 * or link an existing project document). Wires the org-scoped server actions.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  transitionPermitStatusAction,
  attachPermitDocumentAction,
} from "../_actions";
import { completePermitDocumentUploadAction } from "@/lib/development/server/documents/project-file-actions";
import { uploadKbFile } from "@/components/development/knowledge-base/kb-upload";
import { KB_UPLOAD_RULES } from "@/lib/development/knowledge-base/kb-upload-rules";
import { errorText } from "@/lib/errors/user-error-pure";

const STATUSES = [
  "planned",
  "preparing",
  "submitted",
  "under_review",
  "approved",
  "rejected",
  "expired",
  "renewed",
  "cancelled",
] as const;

type PermitStatus = (typeof STATUSES)[number];

export function PermitStatusControl({
  permitId,
  slug,
  currentStatus,
}: {
  permitId: string;
  slug: string;
  currentStatus: string;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [newStatus, setNewStatus] = React.useState<PermitStatus>(
    (currentStatus as PermitStatus) ?? "planned",
  );
  const [receivedAt, setReceivedAt] = React.useState("");
  const [expiresAt, setExpiresAt] = React.useState("");
  const [rejectionReason, setRejectionReason] = React.useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newStatus === "rejected" && !rejectionReason.trim()) {
      setError("A rejection reason is required to reject a permit.");
      return;
    }
    start(async () => {
      const res = await transitionPermitStatusAction({
        permitId,
        slug,
        newStatus,
        receivedAt: receivedAt || undefined,
        expiresAt: expiresAt || undefined,
        rejectionReason:
          newStatus === "rejected" ? rejectionReason : undefined,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3 max-w-md">
      <label className="block text-sm">
        <span className="text-ink-secondary">Set status</span>
        <select
          value={newStatus}
          onChange={(e) => setNewStatus(e.target.value as PermitStatus)}
          className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">
          <span className="text-ink-secondary">Received date</span>
          <input
            type="date"
            value={receivedAt}
            onChange={(e) => setReceivedAt(e.target.value)}
            className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
          />
        </label>
        <label className="block text-sm">
          <span className="text-ink-secondary">Expiry date</span>
          <input
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
          />
        </label>
      </div>
      {newStatus === "rejected" && (
        <label className="block text-sm">
          <span className="text-ink-secondary">Rejection reason</span>
          <textarea
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            rows={2}
            className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
          />
        </label>
      )}
      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending} className="btn btn-dark btn-sm">
          {pending ? "Saving…" : "Update status"}
        </button>
        {error && <span className="text-xs text-danger">{error}</span>}
      </div>
    </form>
  );
}

const PERMIT_DOCUMENT_ROLES = [
  ["approval_letter", "Approval letter"],
  ["permit_certificate", "Permit certificate"],
  ["application", "Application"],
  ["drawing", "Drawing"],
  ["receipt", "Fee receipt"],
  ["correspondence", "Correspondence"],
  ["other", "Other"],
] as const;

type PermitDocumentRole = (typeof PERMIT_DOCUMENT_ROLES)[number][0];

/**
 * Attach a file to a permit: upload a new one (signed upload straight to
 * storage, up to 50 MB) or link a document already in the project's
 * Documents tab.
 */
export function PermitAttachDocument({
  permitId,
  slug,
  linkableDocuments,
}: {
  permitId: string;
  slug: string;
  linkableDocuments: Array<{ id: string; title: string }>;
}) {
  const router = useRouter();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState<number | null>(null);
  const [documentRole, setDocumentRole] =
    React.useState<PermitDocumentRole>("approval_letter");
  const [existingId, setExistingId] = React.useState("");
  const rules = KB_UPLOAD_RULES.permit;

  function upload(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Choose a file to upload.");
      return;
    }
    start(async () => {
      try {
        setProgress(0);
        const uploaded = await uploadKbFile("permit", permitId, file, setProgress);
        const res = await completePermitDocumentUploadAction({
          permitId,
          slug,
          documentRole,
          file: uploaded,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        if (fileRef.current) fileRef.current.value = "";
        router.refresh();
      } catch (err) {
        setError(errorText(err, "Upload failed."));
      } finally {
        setProgress(null);
      }
    });
  }

  function linkExisting() {
    setError(null);
    if (!existingId) return;
    start(async () => {
      const res = await attachPermitDocumentAction({
        permitId,
        slug,
        documentId: existingId,
        documentRole,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setExistingId("");
      router.refresh();
    });
  }

  return (
    <form onSubmit={upload} className="space-y-2 max-w-xl">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <label className="block text-sm">
          <span className="text-ink-secondary">What is it</span>
          <select
            value={documentRole}
            onChange={(e) => setDocumentRole(e.target.value as PermitDocumentRole)}
            className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
          >
            {PERMIT_DOCUMENT_ROLES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-ink-secondary">File</span>
          <input
            ref={fileRef}
            type="file"
            accept={rules.accept}
            className="mt-1 block w-full text-sm"
          />
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending} className="btn btn-secondary btn-sm">
          {progress !== null ? `Uploading… ${progress}%` : pending ? "Saving…" : "Upload file"}
        </button>
        {error && <span className="text-xs text-danger" role="alert">{error}</span>}
      </div>
      <p className="text-[11px] text-ink-tertiary">
        {rules.label}. The file is also listed in the project&apos;s Documents tab.
      </p>
      {linkableDocuments.length > 0 && (
        <div className="flex items-end gap-2 pt-1">
          <label className="block text-sm flex-1">
            <span className="text-ink-secondary">…or link a project document</span>
            <select
              value={existingId}
              onChange={(e) => setExistingId(e.target.value)}
              className="mt-1 block w-full rounded border border-line-soft p-2 text-sm"
            >
              <option value="">— Choose —</option>
              {linkableDocuments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={linkExisting}
            disabled={pending || !existingId}
            className="btn btn-secondary btn-sm"
          >
            Link
          </button>
        </div>
      )}
    </form>
  );
}

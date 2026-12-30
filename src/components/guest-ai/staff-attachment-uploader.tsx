"use client";

import { useState, useTransition } from "react";
import {
  createStaffReplyAttachmentUploadAction,
  registerStaffReplyAttachmentUploadedAction,
  deleteStaffReplyAttachmentAction,
} from "@/features/guest-ai-concierge/attachments-actions";
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_BYTES,
  MAX_ATTACHMENTS_PER_REPLY,
  formatBytes,
} from "@/features/guest-ai-concierge/attachments-pure";

interface StaffUploadedFile {
  id: string;
  fileName: string;
  sizeBytes: number;
  visibility: "guest_visible" | "internal_only";
  status: "uploading" | "uploaded" | "failed";
}

export function StaffAttachmentUploader({
  handoffId,
  replyId,
  remainingSlots,
  visibility,
  onUploaded,
}: {
  handoffId: string;
  replyId: string;
  remainingSlots: number;
  visibility: "guest_visible" | "internal_only";
  onUploaded?: (id: string) => void;
}) {
  const [files, setFiles] = useState<StaffUploadedFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const remaining = Math.max(0, remainingSlots - files.length);

  function pick(file: File) {
    setError(null);
    if (!(ALLOWED_MIME_TYPES as readonly string[]).includes(file.type)) {
      setError("Only photos (JPEG, PNG, WEBP) and PDF fit here.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError(`This file is too big. The most is ${formatBytes(MAX_FILE_BYTES)}.`);
      return;
    }
    if (remaining === 0) {
      setError(`One message holds ${MAX_ATTACHMENTS_PER_REPLY} files at most.`);
      return;
    }
    startTransition(async () => {
      const issued = await createStaffReplyAttachmentUploadAction({
        handoffId,
        replyId,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        visibility,
      });
      if (!issued.ok) {
        setError(issued.error);
        return;
      }
      const local: StaffUploadedFile = {
        id: issued.attachmentId,
        fileName: file.name,
        sizeBytes: file.size,
        visibility,
        status: "uploading",
      };
      setFiles((prev) => [...prev, local]);
      try {
        const resp = await fetch(issued.signedUrl, {
          method: "PUT",
          body: file,
          headers: { "content-type": file.type },
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      } catch {
        setFiles((prev) =>
          prev.map((f) =>
            f.id === issued.attachmentId
              ? { ...f, status: "failed" }
              : f,
          ),
        );
        setError("The file did not go through. Try again.");
        return;
      }
      const reg = await registerStaffReplyAttachmentUploadedAction({
        attachmentId: issued.attachmentId,
      });
      if (!reg.ok) {
        setFiles((prev) =>
          prev.map((f) =>
            f.id === issued.attachmentId
              ? { ...f, status: "failed" }
              : f,
          ),
        );
        setError(reg.error ?? "Couldn't save the upload.");
        return;
      }
      setFiles((prev) =>
        prev.map((f) =>
          f.id === issued.attachmentId
            ? { ...f, status: "uploaded" }
            : f,
        ),
      );
      onUploaded?.(issued.attachmentId);
    });
  }

  function remove(id: string) {
    startTransition(async () => {
      const res = await deleteStaffReplyAttachmentAction({
        attachmentId: id,
      });
      if (res.ok) {
        setFiles((prev) => prev.filter((f) => f.id !== id));
      } else {
        setError(res.error ?? "Couldn't remove the file.");
      }
    });
  }

  return (
    <div className="chat-add">
      <label className="btn btn-ghost" data-off={remaining === 0 || isPending || undefined}>
        <input
          type="file"
          className="sr-only"
          accept={ALLOWED_MIME_TYPES.join(",")}
          disabled={remaining === 0 || isPending}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) pick(f);
            e.target.value = "";
          }}
        />
        {isPending ? "Adding…" : remaining === 0 ? "No more files fit" : "Add a photo or PDF to it"}
      </label>
      {error && (
        <p role="alert" className="fin-problem">
          {error}
        </p>
      )}
      {files.length > 0 && (
        <ul className="chat-files">
          {files.map((f) => (
            <li key={f.id}>
              <b>{f.fileName}</b>
              <small>
                {formatBytes(f.sizeBytes)}, {f.status === "uploaded" ? "sent" : f.status === "failed" ? "did not go through" : "on its way"}
              </small>
              <button type="button" onClick={() => remove(f.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

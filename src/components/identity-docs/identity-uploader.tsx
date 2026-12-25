"use client";

import { humanize, showDate } from "@/lib/display";
import { useState } from "react";
import {
  EMPTY_IDENTITY_META,
  IdentityMetaFields,
  metaPayload,
  type IdentityMetaValue,
} from "./identity-meta-fields";
import {
  IDENTITY_DOC_TYPE_LABEL,
  IDENTITY_STATUS_LABEL,
  IDENTITY_UPLOAD_ACCEPT,
  IDENTITY_UPLOAD_LABEL,
  validateIdentityFile,
  validateIdentityMeta,
  type IdentityDocType,
  type IdentityStatus,
  type IdentitySubjectType,
} from "@/lib/identity-docs/rules";

export interface ExistingIdentityDoc {
  docType: string;
  country: string | null;
  expiryDate: string | null;
  numberMasked: string | null;
  fileName: string | null;
  effectiveStatus: IdentityStatus;
  reviewReason: string | null;
}

type MetaPayload = ReturnType<typeof metaPayload>;
type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const STATUS_TONE: Record<IdentityStatus, string> = {
  uploaded: "text-ink-2",
  submitted: "text-warning",
  verified: "text-success",
  rejected: "text-danger",
  expired: "text-danger",
  purged: "text-ink-3",
};

/**
 * One identity-document slot: pick type / country / expiry, choose a file,
 * and it goes straight to the PRIVATE bucket through a server-issued signed
 * upload URL. The caller supplies the two server actions (request/complete)
 * already bound to the right subject + slot.
 */
export function IdentityUploader({
  subject,
  slot,
  label,
  hint,
  docTypes,
  existing,
  editable,
  request,
  complete,
  onDone,
}: {
  subject: IdentitySubjectType;
  slot: number;
  label: string;
  hint?: string;
  docTypes: IdentityDocType[];
  existing: ExistingIdentityDoc | null;
  editable: boolean;
  request: (a: { mimeType: string; sizeBytes: number; meta: MetaPayload }) => Promise<Res<{ signedUrl: string; path: string }>>;
  complete: (a: {
    path: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    meta: MetaPayload;
  }) => Promise<Res>;
  onDone: () => void;
}) {
  const [meta, setMeta] = useState<IdentityMetaValue>(EMPTY_IDENTITY_META(docTypes[0] ?? "passport"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(!existing);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setError(null);
    const bad = validateIdentityFile(file);
    if (bad) return setError(bad);
    const m = validateIdentityMeta(metaPayload(meta), { subject, slot });
    if (!m.ok) return setError(m.error);
    setBusy(true);
    try {
      const payload = metaPayload(meta);
      const req = await request({ mimeType: file.type, sizeBytes: file.size, meta: payload });
      if (!req.ok) return setError(req.error);
      const put = await fetch(req.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type, "Cache-Control": "max-age=3600" },
        body: file,
      });
      if (!put.ok) return setError(`Upload failed (HTTP ${put.status}).`);
      const done = await complete({
        path: req.path,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        meta: payload,
      });
      if (!done.ok) return setError(done.error);
      setOpen(false);
      onDone();
    } catch (e) {
      setError((e as Error).message || "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-md border border-line-soft bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{label}</div>
          {hint ? <div className="text-xs text-ink-3">{hint}</div> : null}
        </div>
        {existing ? (
          <span className={`text-xs ${STATUS_TONE[existing.effectiveStatus]}`}>
            {IDENTITY_STATUS_LABEL[existing.effectiveStatus]}
          </span>
        ) : null}
      </div>

      {existing ? (
        <div className="mt-2 text-xs text-ink-2">
          {IDENTITY_DOC_TYPE_LABEL[existing.docType as IdentityDocType] ?? existing.docType}
          {existing.country ? ` · ${existing.country}` : ""}
          {existing.expiryDate ? ` · expires ${showDate(existing.expiryDate)}` : ""}
          {existing.numberMasked ? ` · ${existing.numberMasked}` : ""}
          {existing.fileName ? ` · ${existing.fileName}` : ""}
          {existing.effectiveStatus === "rejected" && existing.reviewReason ? (
            <div className="mt-1 text-danger">Reason: {humanize(existing.reviewReason)}</div>
          ) : null}
        </div>
      ) : null}

      {editable ? (
        open ? (
          <div className="mt-3 space-y-2">
            <IdentityMetaFields value={meta} onChange={setMeta} docTypes={docTypes} disabled={busy} />
            <label className="inline-block cursor-pointer rounded-sm border border-line-soft bg-surface px-3 py-1.5 text-xs hover:bg-muted">
              {busy ? "Uploading…" : existing ? "Choose replacement file" : "Choose file"}
              <input
                type="file"
                accept={IDENTITY_UPLOAD_ACCEPT}
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  void onPick(f);
                }}
              />
            </label>
            <span className="ml-2 text-[11px] text-ink-3">{IDENTITY_UPLOAD_LABEL}</span>
          </div>
        ) : (
          <button
            type="button"
            className="mt-3 text-xs text-ink-2 underline"
            onClick={() => setOpen(true)}
          >
            Replace document
          </button>
        )
      ) : null}
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
    </div>
  );
}

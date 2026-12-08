"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  completeInvestorKycUploadAction,
  removeInvestorKycDocumentAction,
  requestInvestorKycUploadAction,
  submitInvestorKycAction,
} from "@/lib/investor-portal/kyc-actions";
import {
  KYC_UPLOAD_ACCEPT,
  KYC_UPLOAD_LABEL,
  kycValidateFile,
} from "@/lib/investor-kyc/rules";

interface Slot {
  kind: string;
  label: string;
  hint: string;
  current: string | null;
  uploaded: boolean;
}

export function KycUploadPanel({
  slots,
  editable,
  canSubmit,
}: {
  slots: Slot[];
  editable: boolean;
  canSubmit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onPick(kind: string, file: File | undefined) {
    if (!file) return;
    setError(null);
    const invalid = kycValidateFile(file);
    if (invalid) return setError(invalid);
    setBusy(kind);
    try {
      const req = await requestInvestorKycUploadAction({
        docKind: kind,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      });
      if (!req.ok) return setError(req.error);
      const put = await fetch(req.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type, "Cache-Control": "max-age=3600" },
        body: file,
      });
      if (!put.ok) return setError(`Upload failed (HTTP ${put.status}).`);
      const done = await completeInvestorKycUploadAction({
        docKind: kind,
        path: req.path,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      });
      if (!done.ok) return setError(done.error);
      router.refresh();
    } catch (e) {
      setError((e as Error).message || "Upload failed.");
    } finally {
      setBusy(null);
    }
  }

  async function onRemove(kind: string) {
    setError(null);
    setBusy(kind);
    const res = await removeInvestorKycDocumentAction({ docKind: kind });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  async function onSubmit() {
    setError(null);
    setBusy("submit");
    const res = await submitInvestorKycAction();
    setBusy(null);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  return (
    <div className="rounded-[18px] border border-line bg-panel p-[22px] shadow-soft-card">
      <h3 className="font-display mb-1 text-[17px] font-medium text-ink">Documents</h3>
      <p className="mb-4 text-xs text-ink-3">{KYC_UPLOAD_LABEL}. Files are visible only to our compliance team.</p>
      <ul className="divide-y divide-line-soft">
        {slots.map((s) => (
          <li key={s.kind} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink">{s.label}</div>
              <div className="text-xs text-ink-3">{s.hint}</div>
              {s.uploaded ? (
                <div className="mt-1 text-xs text-ink-2">Uploaded: {s.current ?? "file"}</div>
              ) : null}
            </div>
            {editable ? (
              <div className="flex items-center gap-2">
                <label className="cursor-pointer rounded-sm border border-line-soft bg-surface px-3 py-1.5 text-xs hover:bg-muted">
                  {busy === s.kind ? "Uploading…" : s.uploaded ? "Replace" : "Upload"}
                  <input
                    type="file"
                    accept={KYC_UPLOAD_ACCEPT}
                    className="hidden"
                    disabled={busy !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      void onPick(s.kind, f);
                    }}
                  />
                </label>
                {s.uploaded ? (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void onRemove(s.kind)}
                    className="text-xs text-ink-3 underline"
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            ) : (
              <span className="text-xs text-ink-3">{s.uploaded ? "On file" : "—"}</span>
            )}
          </li>
        ))}
      </ul>
      {error ? <p className="mt-3 text-xs text-danger">{error}</p> : null}
      {editable ? (
        <div className="mt-4">
          <button
            type="button"
            disabled={!canSubmit || busy !== null}
            onClick={() => void onSubmit()}
            className="rounded-sm bg-carbon px-4 py-2 text-sm text-ink-inverse disabled:opacity-50"
          >
            {busy === "submit" ? "Submitting…" : "Submit for review"}
          </button>
          {!canSubmit ? (
            <p className="mt-2 text-xs text-ink-3">Upload every document above to enable submission.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

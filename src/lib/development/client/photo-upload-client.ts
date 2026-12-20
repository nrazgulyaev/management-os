"use client";

import {
  createSignedUploadUrlAction,
  registerUploadedAttachmentAction,
} from "@/features/attachments/actions";
import type { OfflinePhoto } from "./offline-queue";
import type { UploadOutcome } from "./photo-drain";

/**
 * Uploads one queued photo through the SAME pipeline as the online
 * AttachmentUploader: signed upload URL -> PUT to storage -> register.
 * The photo's client id is the idempotency key, so a retry after a lost
 * response reuses the same attachment row (and an already-uploaded one is
 * acknowledged without re-uploading). The server re-checks the parent
 * (task / ticket / checklist item) belongs to the caller's org.
 */

const PERMANENT_HINTS = [
  "not found",
  "unsupported",
  "exceeds",
  "review the upload",
  "too large",
];

function classify(error: string): UploadOutcome {
  const e = error.toLowerCase();
  if (PERMANENT_HINTS.some((h) => e.includes(h))) {
    return { kind: "permanent", reason: error };
  }
  return { kind: "retry", reason: error };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function extFor(mime: string): string {
  return (mime.split("/")[1] || "jpg").replace("jpeg", "jpg");
}

export async function uploadQueuedPhoto(photo: OfflinePhoto): Promise<UploadOutcome> {
  const m = photo.metadata;
  const mime = photo.blob.type || "image/jpeg";
  const fileName = `${photo.id}.${extFor(mime)}`;

  // Legacy dev-os site-report photos use the JSON bridge.
  if (!m.target && !m.taskId && m.siteReportId) {
    try {
      const res = await fetch("/api/development/site-reports/photos/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportId: m.siteReportId,
          caption: m.description ?? null,
          fileName,
          mimeType: mime,
          sizeBytes: photo.blob.size,
          fileBase64: await blobToBase64(photo.blob),
          gpsLat: m.geo?.lat ?? null,
          gpsLng: m.geo?.lng ?? null,
        }),
      });
      if (res.ok) return { kind: "ok" };
      if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 408 && res.status !== 429) {
        return { kind: "permanent", reason: `Rejected (HTTP ${res.status})` };
      }
      return { kind: "retry", reason: `HTTP ${res.status}` };
    } catch (e) {
      return { kind: "retry", reason: e instanceof Error ? e.message : "Network error" };
    }
  }

  const target = m.target ?? (m.taskId ? "task" : null);
  const targetId = m.targetId ?? m.taskId;
  if (!target || !targetId) {
    return { kind: "permanent", reason: "Photo has no attachment target" };
  }

  try {
    const geoNote = m.geo
      ? ` (GPS ${m.geo.lat.toFixed(6)}, ${m.geo.lng.toFixed(6)})`
      : "";
    const fd = new FormData();
    fd.set("target", target);
    fd.set("targetId", targetId);
    fd.set("fileName", fileName);
    fd.set("mimeType", mime);
    fd.set("sizeBytes", String(photo.blob.size));
    fd.set("attachmentType", "photo");
    fd.set("clientUploadId", photo.id);
    const caption = `${m.description?.trim() ?? ""}${geoNote}`.trim();
    if (caption) fd.set("caption", caption.slice(0, 500));

    const req = await createSignedUploadUrlAction(null, fd);
    if (!req.ok) return classify(req.error);
    if (req.alreadyUploaded) return { kind: "ok" };
    if (!req.signedUrl || !req.attachmentId) {
      return { kind: "retry", reason: "No upload URL returned" };
    }

    const put = await fetch(req.signedUrl, {
      method: "PUT",
      headers: { "Content-Type": mime, "Cache-Control": "max-age=3600" },
      body: photo.blob,
    });
    // 400/409 "already exists": the bytes landed on an earlier attempt whose
    // register step was lost — fall through to register.
    if (!put.ok && put.status !== 409 && put.status !== 400) {
      return { kind: "retry", reason: `Storage upload failed (HTTP ${put.status})` };
    }
    if (!put.ok && put.status === 400) {
      const body = (await put.text().catch(() => "")).toLowerCase();
      if (!body.includes("exist") && !body.includes("duplicate")) {
        return { kind: "retry", reason: "Storage upload rejected (HTTP 400)" };
      }
    }

    const reg = new FormData();
    reg.set("attachmentId", req.attachmentId);
    const done = await registerUploadedAttachmentAction(null, reg);
    if (!done.ok) return classify(done.error);
    return { kind: "ok" };
  } catch (e) {
    // Network drop, expired session, server-action transport error: retry.
    return { kind: "retry", reason: e instanceof Error ? e.message : "Upload failed" };
  }
}

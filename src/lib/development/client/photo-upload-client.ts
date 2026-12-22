"use client";

import {
  createSignedUploadUrlAction,
  registerUploadedAttachmentAction,
} from "@/features/attachments/actions";
import { getQueueViewerIdAction } from "@/features/field-sync/viewer-actions";
import {
  registerDevPhotoUploadAction,
  requestDevPhotoUploadAction,
} from "@/lib/development/server/photos/photo-actions";
import { resolvePhotoDestination, type DevPhotoTarget } from "@/lib/development/photos/photo-pure";
import {
  registerInspectionPhotoUploadAction,
  requestInspectionPhotoUploadAction,
} from "@/features/operations/inspection-sync-actions";
import {
  registerPunchPhotoUploadAction,
  requestPunchPhotoUploadAction,
} from "@/lib/development/server/punch-list/punch-sync-actions";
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
  "no destination",
  "cannot add photos",
  "too large",
];

function classify(error: string): UploadOutcome {
  const e = error.toLowerCase();
  if (PERMANENT_HINTS.some((h) => e.includes(h))) {
    return { kind: "permanent", reason: error };
  }
  return { kind: "retry", reason: error };
}

function extFor(mime: string): string {
  return (mime.split("/")[1] || "jpg").replace("jpeg", "jpg");
}

export async function uploadQueuedPhoto(photo: OfflinePhoto): Promise<UploadOutcome> {
  const m = photo.metadata;
  const mime = photo.blob.type || "image/jpeg";
  const fileName = `${photo.id}.${extFor(mime)}`;

  if (m.target === "inspection_item") return uploadInspectionPhoto(photo, mime);
  if (m.target === "punch_item") return uploadPunchPhoto(photo, mime, fileName);

  // The other upload paths act as whoever is signed in: on a shared device only
  // send a photo under the login that took it.
  if (m.owner) {
    try {
      const me = await getQueueViewerIdAction();
      if (me !== m.owner) return { kind: "skip" };
    } catch (e) {
      return { kind: "retry", reason: e instanceof Error ? e.message : "Upload failed", network: true };
    }
  }

  // Dev OS photos: site report, or the project photo inbox (no report yet).
  if (!m.target && !m.taskId && (m.siteReportId || m.projectId)) {
    const dest = resolvePhotoDestination(m);
    if (!dest.target) return { kind: "permanent", reason: dest.error ?? "No destination" };
    return uploadDevOsPhoto(photo, dest.target, mime, fileName);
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

    const putFail = await putToSignedUrl(req.signedUrl, mime, photo.blob);
    if (putFail) return putFail;

    const reg = new FormData();
    reg.set("attachmentId", req.attachmentId);
    const done = await registerUploadedAttachmentAction(null, reg);
    if (!done.ok) return classify(done.error);
    return { kind: "ok" };
  } catch (e) {
    // Network drop, expired session, server-action transport error: retry.
    return { kind: "retry", reason: e instanceof Error ? e.message : "Upload failed", network: true };
  }
}

/**
 * PUT the bytes to a signed upload URL. Returns null on success, or a retry
 * outcome. 400/409 "already exists" means the bytes landed on an earlier
 * attempt whose register step was lost, so it counts as success.
 */
async function putToSignedUrl(signedUrl: string, mime: string, blob: Blob): Promise<UploadOutcome | null> {
  const put = await fetch(signedUrl, {
    method: "PUT",
    headers: { "Content-Type": mime, "Cache-Control": "max-age=3600" },
    body: blob,
  });
  if (put.ok || put.status === 409) return null;
  if (put.status === 400) {
    const body = (await put.text().catch(() => "")).toLowerCase();
    if (body.includes("exist") || body.includes("duplicate")) return null;
    return { kind: "retry", reason: "Storage upload rejected (HTTP 400)" };
  }
  return { kind: "retry", reason: `Storage upload failed (HTTP ${put.status})` };
}

async function uploadDevOsPhoto(photo: OfflinePhoto, target: DevPhotoTarget, mime: string, fileName: string): Promise<UploadOutcome> {
  const m = photo.metadata;
  try {
    const req = await requestDevPhotoUploadAction({
      clientUploadId: photo.id,
      target,
      siteReportId: target === "site_report" ? m.siteReportId : null,
      projectId: target === "inbox" ? m.projectId : null,
      villaId: m.villaId ?? null,
      location: m.location ?? null,
      caption: m.description?.trim() ? m.description.trim().slice(0, 500) : null,
      fileName,
      mimeType: mime,
      sizeBytes: photo.blob.size,
      takenAt: m.takenAt ?? photo.createdAt,
      gpsLat: m.geo?.lat ?? null,
      gpsLng: m.geo?.lng ?? null,
    });
    if (!req.ok) return classify(req.error);
    if (req.alreadyUploaded) return { kind: "ok" };
    if (!req.signedUrl) return { kind: "retry", reason: "No upload URL returned" };
    const putFail = await putToSignedUrl(req.signedUrl, mime, photo.blob);
    if (putFail) return putFail;
    const done = await registerDevPhotoUploadAction({ uploadId: req.uploadId });
    if (!done.ok) return classify(done.error);
    return { kind: "ok" };
  } catch (e) {
    return { kind: "retry", reason: e instanceof Error ? e.message : "Upload failed", network: true };
  }
}

type FieldPhotoReply = {
  ok: boolean;
  error?: string;
  retry?: boolean;
  wrongUser?: boolean;
  alreadyUploaded?: boolean;
  dryRun?: boolean;
  signedUrl?: string;
};

function replyOutcome(r: FieldPhotoReply): UploadOutcome | null {
  if (r.ok) return null;
  if (r.wrongUser) return { kind: "skip" };
  return r.retry ? { kind: "retry", reason: r.error ?? "Retry" } : classify(r.error ?? "Upload failed");
}

/** Queued inspection photo: request -> PUT -> register; the client id is the idempotency key. */
async function uploadInspectionPhoto(photo: OfflinePhoto, mime: string): Promise<UploadOutcome> {
  const m = photo.metadata;
  if (!m.targetId) return { kind: "permanent", reason: "Photo has no inspection item" };
  const a = { clientUploadId: photo.id, queuedBy: m.owner ?? "", itemId: m.targetId, mimeType: mime, sizeBytes: photo.blob.size };
  try {
    const req: FieldPhotoReply = await requestInspectionPhotoUploadAction(a);
    const bad = replyOutcome(req);
    if (bad) return bad;
    if (req.alreadyUploaded) return { kind: "ok" };
    if (!req.dryRun && req.signedUrl) {
      const putFail = await putToSignedUrl(req.signedUrl, mime, photo.blob);
      if (putFail) return putFail;
    }
    const done: FieldPhotoReply = await registerInspectionPhotoUploadAction({ ...a, dryRun: req.dryRun === true });
    return replyOutcome(done) ?? { kind: "ok" };
  } catch (e) {
    return { kind: "retry", reason: e instanceof Error ? e.message : "Upload failed", network: true };
  }
}

/** Queued punch photo (snag by id, or by the client id of its offline create). */
async function uploadPunchPhoto(photo: OfflinePhoto, mime: string, fileName: string): Promise<UploadOutcome> {
  const m = photo.metadata;
  if (!m.targetId && !m.targetClientId) return { kind: "permanent", reason: "Photo has no snag" };
  const a = {
    clientUploadId: photo.id,
    queuedBy: m.owner ?? "",
    itemId: m.targetId ?? null,
    itemClientId: m.targetClientId ?? null,
    kind: m.photoKind ?? ("before" as const),
    caption: m.description?.trim() ? m.description.trim().slice(0, 500) : null,
    fileName: m.fileName ?? fileName,
    mimeType: mime,
    sizeBytes: photo.blob.size,
  };
  try {
    const req: FieldPhotoReply = await requestPunchPhotoUploadAction(a);
    const bad = replyOutcome(req);
    if (bad) return bad;
    if (req.alreadyUploaded) return { kind: "ok" };
    if (!req.dryRun && req.signedUrl) {
      const putFail = await putToSignedUrl(req.signedUrl, mime, photo.blob);
      if (putFail) return putFail;
    }
    const done: FieldPhotoReply = await registerPunchPhotoUploadAction({ ...a, dryRun: req.dryRun === true });
    return replyOutcome(done) ?? { kind: "ok" };
  } catch (e) {
    return { kind: "retry", reason: e instanceof Error ? e.message : "Upload failed", network: true };
  }
}

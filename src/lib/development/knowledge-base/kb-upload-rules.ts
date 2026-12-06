/**
 * PROD-6 — pure upload rules for knowledge-base files (shared by the client
 * uploader for early validation and the server actions for enforcement).
 */

export const KB_BUCKET = "arconique-documents";

export type KbUploadTarget = "drawing" | "quality_standard";

const MB = 1024 * 1024;

export const KB_UPLOAD_RULES: Record<
  KbUploadTarget,
  { mimeTypes: readonly string[]; maxBytes: number; label: string; accept: string }
> = {
  drawing: {
    mimeTypes: ["application/pdf", "image/png", "image/jpeg", "image/webp"],
    maxBytes: 50 * MB,
    label: "PDF, PNG, JPEG or WebP up to 50 MB",
    accept: "application/pdf,image/png,image/jpeg,image/webp",
  },
  quality_standard: {
    mimeTypes: ["image/png", "image/jpeg", "image/webp"],
    maxBytes: 15 * MB,
    label: "PNG, JPEG or WebP up to 15 MB",
    accept: "image/png,image/jpeg,image/webp",
  },
};

const EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export function kbExtension(mimeType: string): string {
  return EXT[mimeType] ?? "bin";
}

/** Storage prefix every KB object of a target lives under (org-partitioned). */
export function kbPathPrefix(organizationId: string, target: KbUploadTarget, targetId: string): string {
  return `org/${organizationId}/${target}/${targetId}/`;
}

/** Client-side pre-check; the server re-validates. Returns an error or null. */
export function kbValidateFile(
  target: KbUploadTarget,
  file: { type: string; size: number },
): string | null {
  const rules = KB_UPLOAD_RULES[target];
  if (!rules.mimeTypes.includes(file.type)) {
    return `Unsupported file type (${file.type || "unknown"}). Allowed: ${rules.label}.`;
  }
  if (file.size > rules.maxBytes) {
    return `File is ${(file.size / MB).toFixed(1)} MB — the limit is ${Math.round(rules.maxBytes / MB)} MB.`;
  }
  return null;
}

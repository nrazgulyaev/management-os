/**
 * PROD-6 — pure upload rules for Dev OS files: knowledge-base drawings and
 * quality-standard photos, plus project documents and permit documents
 * (shared by the client uploader for early validation and the server actions
 * for enforcement).
 */

export const KB_BUCKET = "arconique-documents";

export type KbUploadTarget = "drawing" | "quality_standard" | "project_document" | "permit";

const MB = 1024 * 1024;

const OFFICE_DOC_MIME = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

const OFFICE_DOC_RULE = {
  mimeTypes: OFFICE_DOC_MIME,
  maxBytes: 50 * MB,
  label: "PDF, image (PNG/JPEG/WebP), Word or Excel up to 50 MB",
  accept: [".pdf", ".png", ".jpg", ".jpeg", ".webp", ".doc", ".docx", ".xls", ".xlsx", ...OFFICE_DOC_MIME].join(","),
};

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
  project_document: OFFICE_DOC_RULE,
  permit: OFFICE_DOC_RULE,
};

const EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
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

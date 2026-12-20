/** Dev OS photo uploads — pure validation/path helpers (no DB, client-safe). */

export const DEV_PHOTO_BUCKET = "dev-os-site-photos";
export const DEV_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const DEV_PHOTO_MIME = ["image/jpeg", "image/png", "image/webp", "image/heic"] as const;
export const SITE_REPORT_OPEN_STATUSES = ["draft", "submitted"] as const;

export type DevPhotoTarget = "site_report" | "inbox";

export function isAllowedPhotoMime(mime: string): boolean {
  return (DEV_PHOTO_MIME as readonly string[]).includes(mime);
}

export function extForMime(mime: string, fileName = ""): string {
  const fromName = fileName.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (fromName && /^(jpe?g|png|webp|heic)$/.test(fromName)) return fromName === "jpeg" ? "jpg" : fromName;
  switch (mime) {
    case "image/png": return "png";
    case "image/webp": return "webp";
    case "image/heic": return "heic";
    default: return "jpg";
  }
}

export function slugSegment(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";
}

/** Storage path. Report photos are grouped by report date, inbox photos by month. */
export function buildDevPhotoPath(input: {
  projectSlug: string;
  target: DevPhotoTarget;
  uniqueId: string;
  mime: string;
  fileName: string;
  reportDate?: string | null;
  now?: Date;
}): string {
  const ext = extForMime(input.mime, input.fileName);
  const slug = slugSegment(input.projectSlug);
  if (input.target === "site_report") {
    const d = input.reportDate && /^\d{4}-\d{2}-\d{2}$/.test(input.reportDate) ? input.reportDate : (input.now ?? new Date()).toISOString().slice(0, 10);
    return `${slug}/${d}/${input.uniqueId}.${ext}`;
  }
  const n = input.now ?? new Date();
  const ym = `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, "0")}`;
  return `${slug}/inbox/${ym}/${input.uniqueId}.${ext}`;
}

export function canAddToReport(status: string): boolean {
  return (SITE_REPORT_OPEN_STATUSES as readonly string[]).includes(status);
}

/**
 * Where must a queued photo go? Report wins over inbox. Returns an error
 * string when the metadata is unusable (so the drain marks it permanent).
 */
export function resolvePhotoDestination(m: {
  siteReportId?: string | null;
  projectId?: string | null;
}): { target: DevPhotoTarget; error?: undefined } | { target?: undefined; error: string } {
  if (m.siteReportId) return { target: "site_report" };
  if (m.projectId) return { target: "inbox" };
  return { error: "Photo has no destination: choose a project (photo inbox) or a site report" };
}

/** Short caption text used for the document title. */
export function photoTitle(caption: string | null | undefined, fileName: string): string {
  const c = (caption ?? "").trim();
  return (c || fileName).slice(0, 200);
}

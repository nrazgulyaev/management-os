"use client";

import { requestKbUploadAction } from "@/lib/development/server/knowledge-base/kb-file-actions";
import { kbValidateFile, type KbUploadTarget } from "@/lib/development/knowledge-base/kb-upload-rules";

export interface UploadedKbFile {
  path: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * PROD-6 — upload one knowledge-base file straight to Supabase Storage via a
 * server-minted signed URL (bypasses the 4.5 MB function body limit).
 * Throws an Error with a user-facing message on any failure.
 */
export async function uploadKbFile(
  target: KbUploadTarget,
  targetId: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<UploadedKbFile> {
  const invalid = kbValidateFile(target, file);
  if (invalid) throw new Error(invalid);
  const req = await requestKbUploadAction({
    target,
    targetId,
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  });
  if (!req.ok) throw new Error(req.error);

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100));
    });
    xhr.addEventListener("load", () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (HTTP ${xhr.status}).`)),
    );
    xhr.addEventListener("error", () => reject(new Error("Network error during upload.")));
    xhr.addEventListener("abort", () => reject(new Error("Upload cancelled.")));
    xhr.open("PUT", req.signedUrl);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.setRequestHeader("Cache-Control", "max-age=3600");
    xhr.send(file);
  });

  return { path: req.path, fileName: file.name, mimeType: file.type, sizeBytes: file.size };
}

"use server";

import { revalidatePath } from "next/cache";
import { deletePunchPhoto } from "./punch-photo";

/** Thin RPC wrapper so the gallery client island can delete a photo; auth + org checks live in deletePunchPhoto. */
export async function deletePunchPhotoAction(photoId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await deletePunchPhoto(photoId);
    revalidatePath("/development-os/punch-list");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Failed" };
  }
}

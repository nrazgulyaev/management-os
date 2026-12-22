"use server";

import { revalidatePath } from "next/cache";
import { deletePunchPhoto } from "./punch-photo";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

/** Thin RPC wrapper so the gallery client island can delete a photo; auth + org checks live in deletePunchPhoto. */
export async function deletePunchPhotoAction(photoId: string): Promise<{ ok: boolean; error?: string }> {
  return userFacing(async () => {
  await requireOrgStaff();
  try {
    await deletePunchPhoto(photoId);
    revalidatePath("/development-os/punch-list");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e, "Failed") };
  }
});
}

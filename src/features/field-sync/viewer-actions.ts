"use server";

import { getCurrentAppUser } from "@/features/auth/current-user";

/** Who the offline queue would upload as right now (app-user id, null if signed out). */
export async function getQueueViewerIdAction(): Promise<string | null> {
  return (await getCurrentAppUser())?.id ?? null;
}

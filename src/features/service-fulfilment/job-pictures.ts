import "server-only";

import { listAppUsers } from "@/features/auth/users-service";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import type { FulfilmentRow } from "./services";

/** Villa photos and names, and the names of colleagues: what a list of jobs needs beside the jobs. */
export async function loadJobPictures(jobs: FulfilmentRow[]) {
  const [villas, users, photos] = await Promise.all([
    listVillas(),
    listAppUsers(),
    getVillaHeroUrls([...new Set(jobs.flatMap((j) => (j.villa ? [j.villa.id] : [])))]).catch((): Record<string, string> => ({})),
  ]);
  return { photos, names: new Map(villas.map((v) => [v.id, v.name])), people: new Map(users.map((u) => [u.id, u.fullName || "A colleague"])) };
}

import "server-only";

import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { BUCKET_DESCRIPTORS } from "./storage-overview";

export interface BucketLiveState {
  name: string;
  exists: boolean;
  /** Actual public flag in Supabase (null when the bucket is missing). */
  isPublic: boolean | null;
  /** True when the live public flag matches the expected privacy. */
  privacyMatches: boolean | null;
}

export type StorageHealth =
  | { ok: true; buckets: BucketLiveState[]; missing: string[]; misconfigured: string[] }
  | { ok: false; error: string };

/**
 * Live storage check: lists buckets with the service-role client and
 * compares them with every bucket the code expects. One authenticated
 * network call; reads nothing from the buckets themselves.
 */
export async function getStorageBucketHealth(): Promise<StorageHealth> {
  const admin = getSupabaseAdmin();
  if (!admin) {
    return { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY is not set — storage cannot be checked." };
  }
  let data: { name: string; public: boolean }[] | null;
  try {
    const res = await admin.storage.listBuckets();
    if (res.error) return { ok: false, error: res.error.message };
    data = res.data;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  const live = new Map((data ?? []).map((b) => [b.name, b.public]));
  const buckets = BUCKET_DESCRIPTORS.map((d): BucketLiveState => {
    const isPublic = live.has(d.name) ? Boolean(live.get(d.name)) : null;
    return {
      name: d.name,
      exists: isPublic !== null,
      isPublic,
      privacyMatches: isPublic === null ? null : isPublic === (d.privacy === "public"),
    };
  });
  return {
    ok: true,
    buckets,
    missing: buckets.filter((b) => !b.exists).map((b) => b.name),
    misconfigured: buckets.filter((b) => b.privacyMatches === false).map((b) => b.name),
  };
}

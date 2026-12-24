import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { villaPhotos } from "@/lib/db/schema/villa-photos";

/** Photo of the guest's own villa. `villaId` must come from a resolved stay token. */
export async function getStayCoverPhoto(villaId: string): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({ url: villaPhotos.url })
    .from(villaPhotos)
    .where(and(eq(villaPhotos.villaId, villaId), inArray(villaPhotos.kind, ["hero", "outside", "gallery", "aerial", "room"])))
    .orderBy(sql`${villaPhotos.kind} = 'hero' desc`, asc(villaPhotos.position), asc(villaPhotos.createdAt))
    .limit(1);
  return row?.url ?? null;
}

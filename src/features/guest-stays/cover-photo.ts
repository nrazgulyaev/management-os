import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { villaPhotos } from "@/lib/db/schema/villa-photos";
import { projects, villas } from "@/lib/db/schema/projects";

/** Photo of the guest's own villa. `villaId` must come from a resolved stay token. */
export async function getStayCoverPhoto(villaId: string): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select({ url: villaPhotos.url })
    .from(villaPhotos)
    .innerJoin(villas, eq(villas.id, villaPhotos.villaId))
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(
      and(
        eq(villaPhotos.villaId, villaId),
        // a photo is shown only when it belongs to the company that owns the villa
        eq(villaPhotos.organizationId, projects.organizationId),
        inArray(villaPhotos.kind, ["hero", "outside", "gallery", "aerial", "room"]),
      ),
    )
    .orderBy(sql`${villaPhotos.kind} = 'hero' desc`, asc(villaPhotos.position), asc(villaPhotos.createdAt))
    .limit(1);
  return row?.url ?? null;
}

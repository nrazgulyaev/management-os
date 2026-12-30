import "server-only";

import { and, asc, eq, isNull, notInArray, or } from "drizzle-orm";
import { inventoryLocations } from "@/lib/db/schema/inventory";
import { projects, villas } from "@/lib/db/schema/projects";
import type { Tx } from "@/features/inventory/apply-movement";

/** The place that stands for the villa itself. Made the first time it is needed. */
export async function villaPlace(tx: Tx, organizationId: string, villaId: string): Promise<string> {
  // The villa row is locked so that two people at once do not make two places.
  const [villa] = await tx
    .select({ code: villas.unitCode, name: villas.name, projectId: villas.projectId })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, villaId), eq(projects.organizationId, organizationId)))
    .for("update", { of: villas });
  if (!villa) throw new Error("Villa not found.");
  const [place] = await tx
    .select({ id: inventoryLocations.id })
    .from(inventoryLocations)
    .where(and(eq(inventoryLocations.organizationId, organizationId), eq(inventoryLocations.villaId, villaId), eq(inventoryLocations.status, "active")))
    .orderBy(asc(inventoryLocations.createdAt))
    .limit(1);
  if (place) return place.id;
  const [made] = await tx
    .insert(inventoryLocations)
    .values({ organizationId, villaId, projectId: villa.projectId, locationType: "villa_storage", name: [villa.code, villa.name].filter(Boolean).join(" · ") })
    .returning({ id: inventoryLocations.id });
  return made!.id;
}

/** The store of the complex, or the common one. Made the first time it is needed. */
export async function storePlace(tx: Tx, organizationId: string, projectId: string | null): Promise<string> {
  const rows = await tx
    .select({ id: inventoryLocations.id, projectId: inventoryLocations.projectId })
    .from(inventoryLocations)
    .where(
      and(
        eq(inventoryLocations.organizationId, organizationId),
        isNull(inventoryLocations.villaId),
        eq(inventoryLocations.status, "active"),
        notInArray(inventoryLocations.locationType, ["supplier", "disposal"]),
        projectId ? or(eq(inventoryLocations.projectId, projectId), isNull(inventoryLocations.projectId)) : undefined,
      ),
    )
    .orderBy(asc(inventoryLocations.createdAt));
  const place = rows.find((r) => r.projectId === projectId) ?? rows[0];
  if (place) return place.id;
  const [project] = projectId ? await tx.select({ name: projects.name }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId))) : [];
  const [made] = await tx
    .insert(inventoryLocations)
    .values({ organizationId, projectId: project ? projectId : null, locationType: "warehouse", name: project ? `Store, ${project.name}` : "Store" })
    .returning({ id: inventoryLocations.id });
  return made!.id;
}

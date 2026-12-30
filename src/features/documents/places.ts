import "server-only";

import { listBookings } from "@/features/bookings/services";
import { listSuppliers } from "@/features/inventory/services";
import { listOwners } from "@/features/owners/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { safeQuery } from "@/lib/development/safe-query";

export type Place = { id: string; label: string };

/** What a document can belong to, by name: nobody knows an id by heart. */
export async function listDocumentPlaces(): Promise<Record<string, Place[]>> {
  const [villas, owners, projects, bookings, suppliers] = await Promise.all([
    safeQuery("documents.villas", listVillas(), []),
    safeQuery("documents.owners", listOwners(), []),
    safeQuery("documents.projects", listProjects(), []),
    safeQuery("documents.bookings", listBookings(), []),
    safeQuery("documents.suppliers", listSuppliers(), []),
  ]);
  return {
    villa: villas.map((v) => ({ id: v.id, label: [v.name ?? v.unitCode, v.projectName].filter(Boolean).join(", ") })),
    owner: owners.map((o) => ({ id: o.id, label: o.displayName })),
    project: projects.map((p) => ({ id: p.id, label: p.name })),
    booking: bookings.map((b) => ({ id: b.id, label: [b.bookingCode, b.guestName].filter(Boolean).join(", ") })),
    supplier: suppliers.map((s) => ({ id: s.id, label: s.name })),
  };
}

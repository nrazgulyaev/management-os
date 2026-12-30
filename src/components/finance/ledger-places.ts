import "server-only";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";

/** What the ledger forms choose from. */
export async function ledgerPlaces() {
  const [villas, projects] = await Promise.all([listVillas(), listProjects()]);
  return {
    today: baliDate(),
    villas: villas.map((v) => ({ id: v.id, label: v.name && v.name !== v.unitCode ? `${v.name}, ${v.unitCode}` : v.unitCode })),
    projects: projects.map((p) => ({ id: p.id, label: p.name })),
  };
}

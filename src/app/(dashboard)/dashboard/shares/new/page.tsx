import { SectionHeading } from "@/components/dashboard/primitives";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listOwners } from "@/features/owners/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { ShareForm } from "./form";

export const metadata = { title: "New ownership share" };
export const dynamic = "force-dynamic";

export default async function NewSharePage({
  searchParams,
}: {
  searchParams: Promise<{ villaId?: string; ownerId?: string }>;
}) {
  const { villaId, ownerId } = await searchParams;
  const [owners, projects, villas] = await Promise.all([
    listOwners(),
    listProjects(),
    listVillas(),
  ]);
  return (
    <div className="flex flex-col gap-8">
      <SectionHeading
        eyebrow="Portfolio · ownership shares · new"
        title="New ownership share"
        subtitle="Pooled shares attach to a project; individual or hybrid shares attach to a villa. The platform never lets active shares for a single villa or pool exceed 100%."
      />
      <DbStatusNotice />
      <ShareForm
        defaultOwnerId={owners.some((o) => o.id === ownerId) ? ownerId : undefined}
        defaultVillaId={villas.some((v) => v.id === villaId) ? villaId : undefined}
        owners={owners.map((o) => ({ id: o.id, label: o.displayName }))}
        projects={projects.map((p) => ({ id: p.id, label: p.name }))}
        villas={villas.map((v) => ({
          id: v.id,
          label: `${v.unitCode} · ${v.projectName}`,
        }))}
      />
    </div>
  );
}

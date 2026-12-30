import { WorkHead } from "@/components/dashboard/work-page";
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
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/shares", label: "Shares in the villas" }} title="New share" lead="Who owns which part of a villa. All shares of one villa together make 100%." />
      <DbStatusNotice />
      <div className="sheet-form">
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
    </div>
  );
}

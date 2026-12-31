import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listOwners } from "@/features/owners/services";
import { poolsOfVillas } from "@/features/villa-pools/of-villas";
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
  const [owners, villas] = await Promise.all([
    listOwners(),
    listVillas(),
  ]);
  const pools = await poolsOfVillas(villas.map((v) => v.id));
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/shares", label: "Shares in the villas" }} title="New share" lead="Who owns which part of a villa. All shares of one villa together make 100%." />
      <DbStatusNotice />
      <div className="sheet-form">
        <ShareForm
          defaultOwnerId={owners.some((o) => o.id === ownerId) ? ownerId : undefined}
          defaultVillaId={villas.some((v) => v.id === villaId) ? villaId : undefined}
          owners={owners.map((o) => ({ id: o.id, label: o.displayName }))}
          villas={villas.map((v) => ({
            id: v.id,
            label: `${v.unitCode} · ${v.projectName}`,
            pool: pools.get(v.id),
          }))}
        />
      </div>
    </div>
  );
}

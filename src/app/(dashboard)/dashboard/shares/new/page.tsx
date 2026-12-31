import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listOwners } from "@/features/owners/services";
import { ownersOfVillas } from "@/features/shares/villa-owners";
import { poolsOfVillas } from "@/features/villa-pools/of-villas";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";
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
  const villaIds = villas.map((v) => v.id);
  const [pools, held] = await Promise.all([poolsOfVillas(villaIds), ownersOfVillas(villaIds)]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/shares", label: "Shares in the villas" }} title="Who owns the villa" lead="Pick the owner and the villa, then save. That is all when the villa has one owner." />
      <DbStatusNotice />
      <div className="sheet-form">
        <ShareForm
          defaultOwnerId={owners.some((o) => o.id === ownerId) ? ownerId : undefined}
          defaultVillaId={villas.some((v) => v.id === villaId) ? villaId : undefined}
          owners={owners.map((o) => ({ id: o.id, label: o.displayName }))}
          today={baliDate()}
          villas={villas.map((v) => ({
            id: v.id,
            label: `${v.unitCode} · ${v.projectName}`,
            pool: pools.get(v.id),
            held: held.get(v.id),
          }))}
        />
      </div>
    </div>
  );
}

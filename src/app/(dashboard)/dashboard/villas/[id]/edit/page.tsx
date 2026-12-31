import { notFound } from "next/navigation";
import { formatCoordinates } from "@/features/villas/geo";
import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { poolsOfVillas } from "@/features/villa-pools/of-villas";
import { VillaForm } from "@/features/villas/form";
import { acOfVillas } from "@/features/villas/ac";
import { getDb } from "@/lib/db/client";
import { getVillaById } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { listVillaPhotos } from "@/features/villas/get-villa-photos";
import { VillaPhotoUploader } from "@/components/villas/villa-photo-uploader";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Edit villa" };
export const dynamic = "force-dynamic";

export default async function EditVillaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [villa, projects, photos] = await Promise.all([
    getVillaById(id),
    listProjects(),
    listVillaPhotos(id),
  ]);
  if (!villa) notFound();
  const pool = (await poolsOfVillas([villa.id])).get(villa.id);
  const db = getDb();
  const ac = db ? (await acOfVillas(db, [villa.id])).get(villa.id) : undefined;

  return (
    <div className="work">
      <WorkHead crumb={{ href: `/dashboard/villas/${villa.id}`, label: villa.name ?? villa.unitCode }} title="Change the villa" lead="The history of the villa keeps who changed what." />
      <DbStatusNotice />
      <div className="sheet-form">
        <VillaForm
          mode="edit"
          projects={projects.map((p) => ({ id: p.id, name: p.name }))}
          defaults={{
            id: villa.id,
            projectId: villa.projectId,
            unitCode: villa.unitCode,
            slug: villa.slug,
            name: villa.name,
            status: villa.status,
            bedrooms: villa.bedrooms,
            bathrooms: villa.bathrooms,
            builtAreaSqm: villa.builtAreaSqm,
            ac,
            landAreaSqm: villa.landAreaSqm,
            poolAreaSqm: villa.poolAreaSqm,
            viewType: villa.viewType,
            pool,
            currentNightlyRateUsd: villa.currentNightlyRateUsd,
            coordinates: formatCoordinates(villa.coordinates),
          }}
          cancelHref={`/dashboard/villas/${villa.id}`}
        />
      </div>
      <VillaPhotoUploader
        villaId={villa.id}
        photos={photos.map((p) => ({ id: p.id, url: p.url, caption: p.caption }))}
      />
    </div>
  );
}

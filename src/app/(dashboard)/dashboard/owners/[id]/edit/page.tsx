import { notFound } from "next/navigation";
import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { OwnerForm } from "@/features/owners/form";
import { getOwnerById } from "@/features/owners/services";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Edit owner" };
export const dynamic = "force-dynamic";

export default async function EditOwnerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const owner = await getOwnerById(id);
  if (!owner) notFound();

  return (
    <div className="work">
      <WorkHead crumb={{ href: `/dashboard/owners/${owner.id}`, label: owner.displayName }} title="Change the owner" lead="The history of the owner keeps who changed what." />
      <DbStatusNotice />
      <div className="sheet-form">
        <OwnerForm
          mode="edit"
          defaults={{
            id: owner.id,
            type: owner.type,
            displayName: owner.displayName,
            legalName: owner.legalName,
            email: owner.email,
            phone: owner.phone,
            nationality: owner.nationality,
            taxResidency: owner.taxResidency,
            status: owner.status,
          }}
          cancelHref={`/dashboard/owners/${owner.id}`}
        />
      </div>
    </div>
  );
}

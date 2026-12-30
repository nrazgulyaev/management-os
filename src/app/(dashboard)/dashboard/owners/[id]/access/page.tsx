import { notFound } from "next/navigation";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { AccessList } from "@/components/admin/access-list";
import { GrantForm } from "@/components/admin/grant-form";
import { getOwnerById } from "@/features/owners/services";
import { listAccessGrantsForOwner } from "@/features/access-grants/services";
import { listAppUsers } from "@/features/auth/users-service";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Owner access" };
export const dynamic = "force-dynamic";

/** Which logins open this owner's cabinet. */
export default async function OwnerAccessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const owner = await getOwnerById(id);
  if (!owner) notFound();
  const [grants, users] = await Promise.all([listAccessGrantsForOwner(id), listAppUsers()]);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: `/dashboard/owners/${owner.id}`, label: owner.displayName }}
        title="Who opens this cabinet"
        lead="These logins see this owner's villas, statements and documents. Every change is recorded."
      />
      <DbStatusNotice />
      <div className="stock-cols cols-top">
        <WorkCard title="Logins" count={grants.length || undefined}>
          {grants.length === 0 ? <p className="case-none">Nobody can open this cabinet yet. Choose a login and open access.</p> : <AccessList grants={grants} by="owner" />}
        </WorkCard>
        <WorkCard title="Open access">
          <GrantForm fixedOwnerId={owner.id} appUsers={users.map((u) => ({ id: u.id, label: `${u.fullName}, ${u.email}` }))} />
        </WorkCard>
      </div>
    </div>
  );
}

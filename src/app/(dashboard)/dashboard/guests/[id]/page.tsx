import { notFound } from "next/navigation";
import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { GuestForm } from "@/features/guests/form";
import { getGuestById } from "@/features/guests/services";
import { canManageEntity } from "@/features/auth/permissions";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Edit guest" };
export const dynamic = "force-dynamic";

export default async function EditGuestPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  // getGuestById is org-scoped (mig 0176) — a foreign guest id reads as null.
  const [guest, canManage] = await Promise.all([
    getGuestById(id),
    canManageEntity("guest"),
  ]);
  if (!guest) notFound();

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/guests", label: "Guests" }} title={guest.fullName} lead="How to reach the guest. Every change is written down." />
      <DbStatusNotice />
      {canManage ? (
        <div className="sheet-form">
          <GuestForm
            mode="edit"
            defaults={{
              id: guest.id,
              fullName: guest.fullName,
              email: guest.email,
              phone: guest.phone,
              nationality: guest.nationality,
              preferredLanguage: guest.preferredLanguage,
              whatsapp: guest.whatsapp,
              status: guest.status,
            }}
            cancelHref="/dashboard/guests"
          />
        </div>
      ) : (
        <p className="case-none">You can look at guests, but not change them.</p>
      )}
    </div>
  );
}

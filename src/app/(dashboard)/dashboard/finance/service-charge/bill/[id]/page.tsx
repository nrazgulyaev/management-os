import { notFound } from "next/navigation";
import { WorkHead } from "@/components/dashboard/work-page";
import { BillSheet } from "@/components/finance/service-charge-parts";
import { requireOrgId } from "@/features/auth/require-org";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { billById } from "@/features/service-charge/queries";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Service charge bill" };
export const dynamic = "force-dynamic";

export default async function BillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const bill = await billById(organizationId, id);
  if (!bill) notFound();
  const [photos, brand] = await Promise.all([getVillaHeroUrls([bill.villaId]).catch((): Record<string, string> => ({})), getOrgBranding(organizationId)]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance/service-charge", label: "Service charge" }} title={`Bill for ${bill.code}`} lead="This is what the owner sees." />
      <BillSheet bill={bill} photo={photos[bill.villaId]} company={brand.displayName} />
    </div>
  );
}

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BillSheet } from "@/components/finance/service-charge-parts";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { getCurrentOwnerContext, getOwnerOrgId } from "@/features/owner-portal/owner-context";
import { ownerBill } from "@/features/service-charge/queries";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Service charge bill" };
export const dynamic = "force-dynamic";

export default async function OwnerBillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const organizationId = await getOwnerOrgId(owner.ownerId);
  const bill = organizationId ? await ownerBill(organizationId, owner.ownerId, id) : null;
  if (!bill) notFound();
  const [photos, brand] = await Promise.all([getVillaHeroUrls([bill.villaId]).catch((): Record<string, string> => ({})), getOrgBranding(organizationId!)]);
  return (
    <div className="flex flex-col">
      <Link href="/owner/service-charge" className="portal-link">
        All bills
      </Link>
      <BillSheet bill={bill} photo={photos[bill.villaId]} company={brand.displayName} />
    </div>
  );
}

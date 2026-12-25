import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PortalHeading } from "@/components/layout/portal-page-header";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { VillaCards } from "@/components/buyer-portal/villa-cards";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { listBuyerUnits } from "@/lib/buyer-portal/units";

export const metadata: Metadata = { title: "My villas · Buyer Portal" };
export const dynamic = "force-dynamic";

export default async function BuyerUnitsPage() {
  const buyer = await getBuyerSession();
  if (!buyer) redirect("/buyer-portal/login");
  // Scoped to this buyer and to portal-visible villas only.
  const units = await listBuyerUnits(buyer.buyerId);

  return (
    <BuyerShell buyerName={buyer.displayName} buyerCode={buyer.buyerCode}>
      <PortalHeading
        title="My villas"
        lead={units.length === 0 ? "No villas are reserved in your name yet." : "Open a villa to see its build, plans and contract."}
      />
      <VillaCards units={units} />
    </BuyerShell>
  );
}

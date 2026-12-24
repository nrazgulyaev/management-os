import { EmptyState } from "@/components/ui/empty-state";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { getBuyerUnitSelections } from "@/lib/development/server/selections/selections";
import { formatDelta } from "@/lib/development/selections/selections-pure";
import { formatDate } from "@/lib/utils";
import { SelectionPicker, type PickerCategory } from "./_picker";

export const metadata: Metadata = { title: "Selections · Buyer Portal" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BuyerUnitSelectionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getBuyerSession();
  if (!session) redirect("/buyer-portal/login");
  if (!UUID.test(id)) notFound();

  // Ownership-scoped: null unless this unit is assigned to the signed-in buyer (404 keeps ids opaque).
  const data = await getBuyerUnitSelections(session.buyerId, session.organizationId, id);
  if (!data) notFound();

  const categories: PickerCategory[] = data.categories.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    deadlineLabel: c.deadline ? formatDate(c.deadline, "short") : null,
    locked: c.locked,
    status: c.selection?.status ?? "none",
    selectedOptionId: c.selection?.optionId ?? null,
    reviewNote: c.selection?.reviewNote ?? null,
    options: c.options.map((o) => ({
      id: o.id,
      name: o.name,
      description: o.description,
      imageUrl: o.imageUrl,
      priceMinor: o.priceDeltaUsdMinor.toString(),
      priceLabel: formatDelta(o.priceDeltaUsdMinor),
      leadTimeDays: o.leadTimeDays,
    })),
  }));

  return (
    <BuyerShell buyerName={session.displayName} buyerCode={session.buyerCode}>
      <Link href="/buyer-portal/selections" className="inline-flex items-center gap-1 text-sm text-ink-secondary hover:text-ink transition-colors">
        <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
        All villas
      </Link>
      <section className="mt-3 mb-6">
        <h1 className="portal-title">
          Selections for {data.unitCode}
          {data.unitName ? ` · ${data.unitName}` : ""}
        </h1>
        <p className="text-sm text-ink-secondary mt-1 max-w-2xl">
          Choose your finishes before each deadline, then submit. Our team reviews every choice. After a deadline the category is closed.
        </p>
      </section>
      {categories.length === 0 ? (
        <div className="card">
          <EmptyState variant="first-run" title="No selections are open for your villa yet" body="Your sales contact will let you know when choices are available." />
        </div>
      ) : (
        <SelectionPicker unitId={data.villaId} categories={categories} />
      )}
    </BuyerShell>
  );
}

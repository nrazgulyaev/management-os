import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { listBuyerSelectionUnits } from "@/lib/development/server/selections/selections";

export const metadata: Metadata = { title: "Selections · Buyer Portal" };
export const dynamic = "force-dynamic";

export default async function BuyerSelectionsPage() {
  const session = await getBuyerSession();
  if (!session) redirect("/buyer-portal/login");
  const units = await listBuyerSelectionUnits(session.buyerId, session.organizationId);

  return (
    <BuyerShell buyerName={session.displayName} buyerCode={session.buyerCode}>
      <section>
        <h2 className="font-display text-2xl tracking-wide text-ink mb-1">Selections &amp; upgrades</h2>
        <p className="text-sm text-ink-secondary max-w-2xl">Choose finishes and upgrades for your villa before each deadline.</p>
      </section>
      <ul className="mt-6 space-y-3">
        {units.length === 0 && <li className="rounded-lg border border-line-soft bg-surface p-6 text-sm text-ink-secondary">No villas are assigned to you yet.</li>}
        {units.map((u) => (
          <li key={u.villa_id}>
            <Link href={`/buyer-portal/selections/${u.villa_id}`} className="block rounded-lg border border-line-soft bg-surface p-5 hover:bg-muted transition-colors">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-ink">
                    {u.unit_code}
                    {u.name ? ` · ${u.name}` : ""}
                  </div>
                  <div className="text-xs text-ink-tertiary">{u.project_name}</div>
                </div>
                <div className="text-sm text-ink-secondary">
                  {u.categories === 0 ? "No selections open yet" : `${u.picks} of ${u.categories} chosen`}
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </BuyerShell>
  );
}

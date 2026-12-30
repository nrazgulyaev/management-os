import { redirect } from "next/navigation";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { getPayoutEditView } from "@/features/owner-portal/payout-edit-actions";
import { listMyVillas } from "@/features/owner-portal/owner-portal-queries";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { OwnerPayoutEditForm } from "@/components/owner-portal/owner-payout-edit-form";

/** The account an owner's withdrawals go to. A change needs a code from the owner's email. */

export const metadata = { title: "Payout account" };
export const dynamic = "force-dynamic";

export default async function OwnerPayoutEditPage() {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const [current, villas] = await Promise.all([getPayoutEditView(), listMyVillas(owner.ownerId).catch(() => [])]);
  const photos = await getVillaHeroUrls(villas.map((v) => v.villaId)).catch((): Record<string, string> => ({}));
  const photo = Object.values(photos)[0] ?? "/os/bands/villa-pool.webp";

  return (
    <div className="bal">
      <div className="bal-top" data-single={current ? undefined : ""}>
        <section className="bal-hero" style={{ backgroundImage: `url(${JSON.stringify(photo)})` }}>
          <h1>Payout account</h1>
          <div className="glass">
            <strong>{current?.hasMethod ? (current.last4 ? `•••• ${current.last4}` : current.accountLabel) : "No account yet"}</strong>
            <p>
              {!current
                ? "Your account can't be shown right now. Please try again later."
                : current.hasMethod
                  ? `${[current.bankName, current.accountLabel, current.currency].filter(Boolean).join(", ")}. Your withdrawals go here.`
                  : "Add one, so that we know where to send your withdrawals."}
            </p>
          </div>
        </section>
        {current && <OwnerPayoutEditForm current={current} disabled={owner.isImpersonating} />}
      </div>
    </div>
  );
}

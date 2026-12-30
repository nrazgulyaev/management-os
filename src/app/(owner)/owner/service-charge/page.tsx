import Link from "next/link";
import { redirect } from "next/navigation";
import { ChargeBar } from "@/components/finance/service-charge-parts";
import { monthName } from "@/features/finance/month-pure";
import { getCurrentOwnerContext, getOwnerOrgId } from "@/features/owner-portal/owner-context";
import { billsOfOwner } from "@/features/service-charge/queries";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Service charge" };
export const dynamic = "force-dynamic";

export default async function OwnerServiceChargePage() {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const organizationId = await getOwnerOrgId(owner.ownerId);
  const bills = organizationId ? await billsOfOwner(organizationId, owner.ownerId) : [];
  const most = bills.reduce((m, b) => (b.totalMinor > m ? b.totalMinor : m), 0n);
  return (
    <div className="flex flex-col">
      <div className="pb-7">
        <h1 className="owner-h1">Service charge</h1>
        <p className="owner-narr">{bills.length === 0 ? "No bills yet. Each month you will see here what it cost to run your villa and the complex." : "What it cost to run the complex and your villa, month by month. Open a bill to see how every amount came out."}</p>
      </div>
      {bills.length > 0 && (
        <>
          <ul className="sc-key" aria-hidden>
            <li data-part="service">Service charge</li>
            <li data-part="utility">Electricity and water</li>
            <li data-part="extra">Extras</li>
          </ul>
          <div className="sc-own">
            {bills.map((b) => (
              <Link key={b.id} href={`/owner/service-charge/${b.id}`}>
                <span>
                  <b>{monthName(b.month)}</b>
                  <small>{[b.code, b.villaName].filter(Boolean).join(" · ")}</small>
                </span>
                <ChargeBar bill={b} most={most} />
                <strong>{formatMoneyMinor(b.totalMinor, b.currency)}</strong>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

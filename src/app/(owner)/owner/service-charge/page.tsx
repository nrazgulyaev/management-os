import Link from "next/link";
import { redirect } from "next/navigation";
import { ChargeBar, MadeOfSheet } from "@/components/finance/service-charge-parts";
import { monthName } from "@/features/finance/month-pure";
import { getCurrentOwnerContext, getOwnerOrgId } from "@/features/owner-portal/owner-context";
import { billsOfOwner, chargesOfOwner } from "@/features/service-charge/queries";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Service charge" };
export const dynamic = "force-dynamic";

export default async function OwnerServiceChargePage() {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const organizationId = await getOwnerOrgId(owner.ownerId);
  const bills = organizationId ? await billsOfOwner(organizationId, owner.ownerId) : [];
  const charges = organizationId ? await chargesOfOwner(organizationId, owner.ownerId, bills, baliDate()) : [];
  const most = bills.reduce((m, b) => (b.totalMinor > m ? b.totalMinor : m), 0n);
  return (
    <div className="flex flex-col">
      <div className="pb-7">
        <h1 className="owner-h1">Service charge</h1>
        <p className="owner-narr">{bills.length === 0 ? "It is paid every month, also while you live in the villa yourself. Your bills will appear here." : "It is paid every month, also while you live in the villa yourself. Open a bill to see how every amount came out."}</p>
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
      {charges.map((c) =>
        c.madeOf ? (
          <MadeOfSheet
            key={c.id}
            title={`What it consists of in ${c.name}`}
            lead={`Shared costs are divided by square metres. ${c.month ? `The amounts are your part in ${monthName(c.month)}.` : "The amounts will appear with your first bill."}`}
            madeOf={c.madeOf}
            currency={c.currency}
            side={
              <dl>
                {c.villas.map((v) => (
                  <div key={v.code}>
                    <dt>{c.villas.length > 1 ? `Part of ${v.code}` : "Your part"}</dt>
                    <dd>
                      {v.percent === null ? "Not set" : `${v.percent.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`}
                      {v.areaSqm !== null && <small>{v.areaSqm.toLocaleString("en-US")} m²</small>}
                    </dd>
                  </div>
                ))}
              </dl>
            }
          />
        ) : (
          <p key={c.id} className="owner-narr">
            The team is still putting together the service charge of {c.name}. You will see here what it consists of.
          </p>
        ),
      )}
    </div>
  );
}

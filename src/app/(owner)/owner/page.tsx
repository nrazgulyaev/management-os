import Link from "next/link";
import { redirect } from "next/navigation";
import { agreementsForOwner } from "@/features/owner-agreements/queries";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { getOwnerHome } from "@/features/owner-portal/get-home";
import { getMyMoney } from "@/features/owner-balance/queries";
import { OwnerHomeView } from "@/components/owner-portal/owner-home-view";
import { APP_TIME_ZONE } from "@/lib/timezone";

/**
 * Owner home — 2026-12 "clean dashboards" redesign. Data: the cached
 * `getOwnerHome` aggregate (scoped to the signed-in owner); rendering in
 * OwnerHomeView.
 */

export const metadata = { title: "Your portfolio" };
export const dynamic = "force-dynamic";

export default async function OwnerHomePage() {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");

  // The home aggregate is cached for minutes; the balance and the agreements are read fresh.
  const [home, money, agreements] = await Promise.all([
    getOwnerHome(owner.ownerId),
    getMyMoney(owner.ownerId).catch(() => null),
    agreementsForOwner(owner.ownerId),
  ]);
  const toConfirm = agreements.filter((a) => a.state === "sent");
  const now = new Date();
  const dateLine = new Intl.DateTimeFormat("en-GB", {
    timeZone: APP_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
  const year = Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE, year: "numeric" }).format(now),
  );

  return (
    <>
      {toConfirm.map(({ row, terms }) => (
        <section key={row.id} className="agr-call">
          <div>
            <h2>Your agreement is ready</h2>
            <p>
              {row.number} for {terms.villas.map((v) => v.name ?? v.code).join(", ")}. It starts to work once you confirm it.
            </p>
          </div>
          <Link href={`/owner/agreements/${row.id}`}>Read and confirm</Link>
        </section>
      ))}
      <OwnerHomeView ownerName={owner.ownerName} dateLine={dateLine} year={year} home={home} money={money} />
    </>
  );
}

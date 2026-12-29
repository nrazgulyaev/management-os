import { redirect } from "next/navigation";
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

  // The home aggregate is cached for minutes; the balance is read fresh.
  const [home, money] = await Promise.all([
    getOwnerHome(owner.ownerId),
    getMyMoney(owner.ownerId).catch(() => null),
  ]);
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

  return <OwnerHomeView ownerName={owner.ownerName} dateLine={dateLine} year={year} home={home} money={money} />;
}

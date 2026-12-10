import { redirect } from "next/navigation";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { enforcePortalProduct } from "@/features/auth/products-access";

export const dynamic = "force-dynamic";

/**
 * Access gate for every signed-in buyer page.
 *
 * The check lives here, in a layout ABOVE the segment's loading.tsx,
 * so a visitor without buyer access gets a real HTTP redirect before
 * any loading skeleton is streamed. When the redirect fired inside the
 * page (below loading.tsx), Next.js had already sent the skeleton and
 * performed the redirect client-side, which crashed with React error
 * #310 for signed-in staff opening /buyer-portal/dashboard.
 *
 * Pages keep their own getBuyerSession() calls (they need the buyer id);
 * the helper is request-memoised, so this costs no extra query.
 */
export default async function BuyerAuthedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getBuyerSession();
  if (!session) redirect("/buyer-portal/login");
  // The buyer portal belongs to Development OS companies.
  await enforcePortalProduct("buyer", session.organizationId);
  return <>{children}</>;
}

import { redirect } from "next/navigation";

/**
 * /dashboard/billing had no page (404) although the trial banner and
 * people typing the URL expect it. The plan picker / current plan lives at
 * /dashboard/billing/upgrade.
 */
export default function BillingIndexPage(): never {
  redirect("/dashboard/billing/upgrade");
}

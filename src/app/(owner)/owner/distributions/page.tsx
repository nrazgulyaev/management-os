import { redirect } from "next/navigation";

/** The old Payouts page: payouts are now part of the balance. Saved links still work. */
export default function OwnerDistributionsPage() {
  redirect("/owner/balance");
}

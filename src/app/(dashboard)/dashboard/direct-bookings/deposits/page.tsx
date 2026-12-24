import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { listDirectBookingDeposits } from "@/features/direct-booking/deposits";
import { requireOrgId } from "@/features/auth/require-org";
import type { adminDepositStatusLabel } from "@/features/direct-booking/deposits-pure";
import { ExpireDepositNowButton } from "@/components/direct-booking/reconcile-buttons";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { formatMinor } from "@/features/direct-booking/detail-pure";
import { ATTENTION_HELP, moneyState, type AttentionReason } from "@/features/direct-booking/stay-money-pure";
import { safeQuery } from "@/lib/development/safe-query";
import { FilterPills, type FilterPillItem } from "@/components/ui/primitives";
import { showMoment } from "@/lib/display";

const DEPOSIT_STATUSES = [
  "draft",
  "pending",
  "requires_action",
  "paid",
  "manually_marked_paid",
  "failed",
  "expired",
  "cancelled",
  "refunded",
] as const;

export const metadata = { title: "Deposits" };
export const dynamic = "force-dynamic";

export default async function DepositsPage({
  searchParams,
}: {
  searchParams?: Promise<{ status?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  type DepStatus = Parameters<typeof adminDepositStatusLabel>[0];
  const status = (sp.status as DepStatus | undefined) || undefined;
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.deposit.read")) {
    return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  }
  const organizationId = await requireOrgId();
  const found = await safeQuery("deposits.list", listDirectBookingDeposits({ status, limit: 200, organizationId }), null, 8000);
  // Payments that wait for a person come first.
  const rows = [...(found ?? [])].sort((a, b) => Number(!!b.deposit.attention) - Number(!!a.deposit.attention));
  const statusPills: FilterPillItem[] = [
    { value: "", label: "All", href: "/dashboard/direct-bookings/deposits" },
    ...DEPOSIT_STATUSES.map((s) => ({
      value: s,
      label: s.replace(/_/g, " "),
      href: `/dashboard/direct-bookings/deposits?status=${s}`,
    })),
  ];
  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/direct-bookings">Direct bookings</Link> /{" "}
            <span>Deposits</span>
          </div>
          <h1>Direct booking deposits</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            What guests paid for direct bookings, online or recorded by the team, and what was returned.
          </p>
        </div>
      </div>

      <FilterPills items={statusPills} current={status ?? ""} label="Status" />

      <div>
        <h2 className="section-title">{rows.length} payments{rows.length === 200 ? " (the newest 200)" : ""}</h2>
        <Card padding="none" overflowHidden>
          <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Request</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col" className="num">Returned</th>
                <th scope="col">Expires</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center text-ink-tertiary">
                    {found === null ? "The list could not be loaded. Reload the page." : status ? "Nothing matches the filter." : "No payments yet."}
                  </td>
                </tr>
              )}
              {rows.map(({ deposit, requestCode, returnedMinor }) => {
                const lab = moneyState({ status: deposit.status, attention: deposit.attention, returnedMinor });
                const isPending =
                  deposit.status === "pending" ||
                  deposit.status === "draft" ||
                  deposit.status === "requires_action";
                const isExpired =
                  deposit.expiresAt &&
                  deposit.expiresAt.getTime() <= Date.now();
                return (
                  <tr key={deposit.id}>
                    <td className="mono text-[12px]">
                      <Link
                        href={`/dashboard/direct-bookings/deposits/${deposit.id}`}
                        className="text-ink hover:text-terra"
                      >
                        {deposit.depositCode}
                      </Link>
                    </td>
                    <td className="mono text-[12px]">{requestCode ?? "—"}</td>
                    <td className="num mono text-[12px]">{formatMinor(deposit.amountMinor, deposit.currency)}</td>
                    <td className="num mono text-[12px]">{returnedMinor > 0n ? formatMinor(returnedMinor, deposit.currency) : "—"}</td>
                    <td className="mono text-[11px] text-ink-tertiary">
                      {showMoment(deposit.expiresAt)}
                      {isPending && isExpired && (
                        <HandoffBadge tone="warn">expired</HandoffBadge>
                      )}
                    </td>
                    <td>
                      <HandoffBadge tone={lab.tone}>{lab.label}</HandoffBadge>
                      {deposit.attention && (
                        <div className="text-[12px] text-ink-2">{ATTENTION_HELP[deposit.attention as AttentionReason]?.title}</div>
                      )}
                    </td>
                    <td>
                      {isPending && <ExpireDepositNowButton id={deposit.id} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </Card>
      </div>
    </>
  );
}

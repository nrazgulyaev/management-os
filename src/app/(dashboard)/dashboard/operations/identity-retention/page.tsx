import type { Metadata } from "next";
import Link from "next/link";
import { requireDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { getRetentionPolicy } from "@/lib/identity-docs/core";
import { getIdentityStorage } from "@/lib/identity-docs/storage";
import { hasPermission, getCurrentUserContext } from "@/features/auth/permissions";
import { IdentityRetentionForm } from "@/components/identity-docs/retention-form";

export const metadata: Metadata = { title: "ID retention · Operations" };
export const dynamic = "force-dynamic";

export default async function IdentityRetentionPage() {
  const [policy, ctx] = await Promise.all([
    requireOrgId().then((org) => getRetentionPolicy(requireDb(), org)),
    getCurrentUserContext(),
  ]);
  const canWrite = ctx.mode === "demo" || hasPermission(ctx, "users.write");
  const storageReady = getIdentityStorage().configured;
  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard">Dashboard</Link> /{" "}
            <Link href="/dashboard/operations">Operations</Link> / <span>ID retention</span>
          </div>
          <h1>Passport / ID retention</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            How long uploaded ID documents are kept. A daily job deletes the files and marks the
            records deleted. Guest IDs default to 30 days after checkout; buyer and investor IDs
            are kept until their account is closed unless you set a window. ID photos taken at
            the desk and the numbers read from them follow the guest window; the numbers are stored
            encrypted.
          </p>
          {!storageReady ? (
            <p className="text-[13px] text-warning mt-2 max-w-[680px]">
              File storage is not set up, so uploads are off and nothing is deleted.
            </p>
          ) : null}
        </div>
      </div>
      {canWrite ? (
        <div className="max-w-[640px]">
          <IdentityRetentionForm policy={policy} />
        </div>
      ) : (
        <div className="rounded-lg border border-line bg-surface p-6 text-sm text-ink-3 max-w-[640px]">
          Guests: {policy.guestDays} days after checkout. Buyers:{" "}
          {policy.buyerDays ? `${policy.buyerDays} days` : "until account closure"}. Investors:{" "}
          {policy.investorDays ? `${policy.investorDays} days` : "until account closure"}. You do not
          have permission to change this.
        </div>
      )}
    </div>
  );
}

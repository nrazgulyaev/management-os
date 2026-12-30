import type { Metadata } from "next";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { requireDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { getRetentionPolicy } from "@/lib/identity-docs/core";
import { getIdentityStorage } from "@/lib/identity-docs/storage";
import { hasPermission, getCurrentUserContext } from "@/features/auth/permissions";
import { IdentityRetentionForm } from "@/components/identity-docs/retention-form";

export const metadata: Metadata = { title: "Passports and IDs" };
export const dynamic = "force-dynamic";

export default async function IdentityRetentionPage() {
  const [policy, ctx] = await Promise.all([
    requireOrgId().then((org) => getRetentionPolicy(requireDb(), org)),
    getCurrentUserContext(),
  ]);
  const canWrite = ctx.mode === "demo" || hasPermission(ctx, "users.write");
  const storageReady = getIdentityStorage().configured;
  const kept = (days: number | null) => (days ? `${days} days` : "until the account is closed");
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/settings", label: "Settings" }}
        title="Passports and IDs"
        lead="How long we keep photos of documents and the numbers read from them. After that they are deleted by themselves, every day."
      />
      {!storageReady && <p className="sheet-note sheet-problem">File storage is not set up, so nobody can upload a document and nothing is deleted.</p>}
      {canWrite ? (
        <IdentityRetentionForm policy={policy} />
      ) : (
        <WorkCard title="Now">
          <p className="case-text">{`Guests: ${policy.guestDays} days after check-out. Buyers: ${kept(policy.buyerDays)}. Investors: ${kept(policy.investorDays)}. Ask an administrator to change this.`}</p>
        </WorkCard>
      )}
    </div>
  );
}

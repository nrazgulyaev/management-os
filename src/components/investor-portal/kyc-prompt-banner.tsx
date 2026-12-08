import "server-only";

import Link from "next/link";
import { getDb } from "@/lib/db/client";
import { getInvestorKycPromptState } from "@/lib/investor-kyc/core";
import { kycPromptFor } from "@/lib/investor-kyc/prompt";

const TONE: Record<string, string> = {
  info: "border-[var(--line,#e4e7ec)] bg-[var(--surface-2,#f9fafb)]",
  warning: "border-[#f5c26b] bg-[#fff8eb]",
  danger: "border-[#f3a29b] bg-[#fff1f0]",
};

/**
 * Portal nudge to complete KYC. `investorId` must be the investor SESSION's
 * id (pages pass `session.investorId`).
 */
export async function KycPromptBanner({ investorId }: { investorId: string }) {
  const db = getDb();
  if (!db) return null;
  const state = await getInvestorKycPromptState(db, investorId).catch(() => null);
  if (!state) return null;
  const prompt = kycPromptFor(state);
  if (!prompt) return null;
  return (
    <div
      role="status"
      className={`flex flex-col gap-3 rounded-lg border px-4 py-3 md:flex-row md:items-center md:justify-between ${TONE[prompt.tone]}`}
    >
      <div>
        <div className="text-[14px] font-medium">{prompt.title}</div>
        <p className="mt-0.5 text-[13px] text-ink-3">{prompt.body}</p>
      </div>
      {prompt.cta ? (
        <Link href="/investor-portal/verification" className="btn btn-primary shrink-0">
          {prompt.cta}
        </Link>
      ) : null}
    </div>
  );
}

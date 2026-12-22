import "server-only";

// Investor subscription / commitment document for the e-sign envelope ceremony
// (migration 0230). Server-only module (NOT "use server"): every function takes
// an explicit organizationId + investorId that callers derive from the session
// (operator: requireOrgId; portal: the investor session). Every read is
// org-scoped through the investor row, and the commitment must belong to the
// named investor.

import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { capitalCommitments, investors } from "@/lib/db/schema/investor-capital";
import { investorCommitmentSignatures } from "@/lib/db/schema/investor-kyc-esign";
import { projects } from "@/lib/db/schema/projects";
import { kycGateDecision } from "@/lib/investor-kyc/rules";
import {
  ESIGN_INVESTOR_CONSENT_TEXT,
  buildInvestorCommitmentSnapshot,
  hashSnapshot,
  type InvestorCommitmentSnapshot,
} from "@/lib/esign/envelope-pure";
import { commitmentOwnedByOrg } from "@/lib/development/server/commitment-scope";

type Db = NonNullable<ReturnType<typeof getDb>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Writer = Db | Tx;

export interface LiveInvestorDocument {
  snapshot: InvestorCommitmentSnapshot;
  hash: string;
  title: string;
  commitmentStatus: string;
  alreadySigned: boolean;
  /** True while the commitment can still be signed (active + unsigned). */
  signable: boolean;
  kycCleared: boolean;
  kycMessage: string | null;
  investorEmail: string | null;
  investorName: string;
}

/** Re-reads the commitment terms from the DB (org + investor scoped) and hashes them. */
export async function buildLiveInvestorDocument(
  w: Writer,
  organizationId: string,
  commitmentId: string,
  investorId: string,
  opts?: { lock?: boolean },
): Promise<LiveInvestorDocument | null> {
  // Investor must be in the org; commitment must belong to that investor (and
  // be org-stamped to the same org, or a legacy NULL-org row).
  const q = w
    .select({
      c: capitalCommitments,
      projectName: projects.name,
      inv: investors,
    })
    .from(capitalCommitments)
    .innerJoin(investors, eq(investors.id, capitalCommitments.investorId))
    .leftJoin(projects, eq(projects.id, capitalCommitments.projectId))
    .where(
      and(
        eq(capitalCommitments.id, commitmentId),
        eq(capitalCommitments.investorId, investorId),
        eq(investors.organizationId, organizationId),
        commitmentOwnedByOrg(organizationId),
      ),
    );
  const [row] = await (opts?.lock ? q.for("update", { of: capitalCommitments }) : q).limit(1);
  if (!row) return null;
  const { c, inv } = row;
  const [sig] = await w
    .select({ id: investorCommitmentSignatures.id })
    .from(investorCommitmentSignatures)
    .where(
      and(
        eq(investorCommitmentSignatures.commitmentId, c.id),
        eq(investorCommitmentSignatures.investorId, investorId),
        eq(investorCommitmentSignatures.organizationId, organizationId),
      ),
    )
    .limit(1);
  const snapshot = buildInvestorCommitmentSnapshot({
    commitmentId: c.id,
    commitmentCode: c.commitmentCode,
    investorId: inv.id,
    investorCode: inv.investorCode,
    investorLegalName: inv.legalName,
    projectId: c.projectId,
    projectName: row.projectName ?? null,
    committedAmountMinor: c.committedAmountMinor,
    committedCurrency: c.committedCurrency,
    committedAmountUsdMinor: c.committedAmountUsdMinor,
    fxRateAtCommitment: c.fxRateAtCommitment,
    profitSharePercent: c.profitSharePercent,
    capitalReturnPriority: c.capitalReturnPriority,
    isLandownerJv: c.isLandownerJv,
  });
  const decision = kycGateDecision(inv);
  const alreadySigned = !!sig || !!c.signedAt;
  return {
    snapshot,
    hash: hashSnapshot(snapshot),
    title: `Subscription agreement — ${row.projectName ?? "Multi-project"} ${c.commitmentCode}`,
    commitmentStatus: c.status,
    alreadySigned,
    signable: c.status === "active" && !alreadySigned,
    kycCleared: decision.cleared,
    kycMessage: decision.cleared ? null : decision.message,
    investorEmail: inv.contactEmail,
    investorName: inv.legalName,
  };
}

/**
 * Records the signature in the SAME place the older typed-name flow does
 * (investor_commitment_signatures + capital_commitments.signed_at), so every
 * existing "is this commitment signed" reader keeps working. Runs inside the
 * envelope's sign transaction. Returns an error string when the commitment was
 * signed meanwhile by the other path (the whole transaction then rolls back).
 */
export async function applyInvestorEnvelopeSignature(
  tx: Tx,
  env: {
    id: string;
    organizationId: string;
    investorId: string;
    subjectId: string;
    documentHash: string;
    documentSnapshot: unknown;
    signerEmail: string;
    provider: string;
  },
  typedName: string,
  signedIp: string | null,
  signedUserAgent: string | null,
  now: Date,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const live = await buildLiveInvestorDocument(tx, env.organizationId, env.subjectId, env.investorId, { lock: true });
  if (!live) return { ok: false, error: "Commitment not found." };
  if (!live.signable) return { ok: false, error: "This commitment can no longer be signed." };
  await tx.insert(investorCommitmentSignatures).values({
    organizationId: env.organizationId,
    commitmentId: env.subjectId,
    investorId: env.investorId,
    investorCode: live.snapshot.investorCode,
    signerName: typedName,
    signerEmail: env.signerEmail,
    method: "esign_envelope",
    providerRef: env.id,
    consentText: ESIGN_INVESTOR_CONSENT_TEXT,
    agreementHash: env.documentHash,
    agreementPayload: env.documentSnapshot as object,
    ipAddress: signedIp,
    userAgent: signedUserAgent,
    signedAt: now,
  });
  await tx
    .update(capitalCommitments)
    .set({
      signedAt: sql`coalesce(${capitalCommitments.signedAt}, ${now.toISOString().slice(0, 10)}::date)`,
      updatedAt: now,
    })
    .where(and(eq(capitalCommitments.id, env.subjectId), eq(capitalCommitments.investorId, env.investorId)));
  return { ok: true };
}

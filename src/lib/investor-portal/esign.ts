import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { investors } from "@/lib/db/schema/investor-capital";
import { esignEnvelopes } from "@/lib/db/schema/esign-envelopes";
import { ESIGN_SUBJECT_INVESTOR_COMMITMENT, effectiveStatus, isInvestorSnapshot } from "@/lib/esign/envelope-pure";

/**
 * Investor-portal view of e-sign envelopes (migration 0230).
 *
 * An investor sees an envelope ONLY when, inside the investor's own
 * organization (read from THEIR investor row, never client input), the
 * envelope's investor_id is the session investor. Email matching is NOT used.
 */

export interface InvestorEnvelope {
  id: string;
  commitmentId: string | null;
  commitmentCode: string | null;
  documentTitle: string;
  /** Effective status: sent | viewed | otp_verified | signed | revoked | superseded | expired. */
  status: string;
  /** True while the investor can still run the signing ceremony. */
  actionable: boolean;
  sentAt: Date;
  expiresAt: Date;
  signedAt: Date | null;
  typedName: string | null;
  documentHash: string;
}

const LIVE = new Set(["sent", "viewed", "otp_verified"]);

async function investorOrg(investorId: string): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const [inv] = await db
    .select({ organizationId: investors.organizationId })
    .from(investors)
    .where(eq(investors.id, investorId))
    .limit(1);
  return inv?.organizationId ?? null;
}

/** Envelopes addressed to this investor (newest first). */
export async function listMyEsignRequests(investorId: string): Promise<InvestorEnvelope[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await investorOrg(investorId);
  if (!organizationId) return [];
  const rows = await db
    .select()
    .from(esignEnvelopes)
    .where(
      and(
        eq(esignEnvelopes.organizationId, organizationId),
        eq(esignEnvelopes.subjectType, ESIGN_SUBJECT_INVESTOR_COMMITMENT),
        eq(esignEnvelopes.investorId, investorId),
      ),
    )
    .orderBy(desc(esignEnvelopes.sentAt));
  const now = new Date();
  return rows.map((e) => {
    const status = effectiveStatus(e, now);
    const snap = isInvestorSnapshot(e.documentSnapshot) ? e.documentSnapshot : null;
    return {
      id: e.id,
      commitmentId: e.subjectId,
      commitmentCode: snap?.commitmentCode ?? null,
      documentTitle: e.documentTitle,
      status,
      actionable: LIVE.has(status),
      sentAt: e.sentAt,
      expiresAt: e.tokenExpiresAt,
      signedAt: e.signedAt,
      typedName: e.typedName,
      documentHash: e.documentHash,
    };
  });
}

/**
 * Authorisation gate for the portal ceremony: the envelope must be one of the
 * session investor's own. Returns the org to pair with the envelope id.
 */
export async function resolveMyEnvelopeRef(
  investorId: string,
  envelopeId: string,
): Promise<{ envelopeId: string; organizationId: string } | null> {
  const organizationId = await investorOrg(investorId);
  if (!organizationId) return null;
  const mine = await listMyEsignRequests(investorId);
  if (!mine.some((e) => e.id === envelopeId)) return null;
  return { envelopeId, organizationId };
}

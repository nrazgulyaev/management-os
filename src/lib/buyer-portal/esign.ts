import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { buyers } from "@/lib/db/schema/buyers";
import { contractGroups } from "@/lib/db/schema/sales";
import { esignEnvelopes } from "@/lib/db/schema/esign-envelopes";
import { effectiveStatus } from "@/lib/esign/envelope-pure";

/**
 * Buyer-portal view of e-sign envelopes (migration 0224).
 *
 * A buyer sees an envelope ONLY when, inside the buyer's own organization,
 * either the contract group's contact is the buyer's contact record, or the
 * envelope's signer email equals the buyer's primary email. Both comparisons
 * are against the session's buyer row, never client input.
 */

export interface BuyerEnvelope {
  id: string;
  contractGroupId: string;
  documentTitle: string;
  /** Effective status: sent | viewed | otp_verified | signed | revoked | superseded | expired. */
  status: string;
  /** True while the buyer can still run the signing ceremony. */
  actionable: boolean;
  sentAt: Date;
  expiresAt: Date;
  signedAt: Date | null;
  typedName: string | null;
  documentHash: string;
}

const LIVE = new Set(["sent", "viewed", "otp_verified"]);

export async function listBuyerEnvelopes(buyerId: string): Promise<BuyerEnvelope[]> {
  const db = getDb();
  if (!db) return [];
  const [buyer] = await db
    .select({
      organizationId: buyers.organizationId,
      contactId: buyers.contactId,
      primaryEmail: buyers.primaryEmail,
    })
    .from(buyers)
    .where(eq(buyers.id, buyerId))
    .limit(1);
  if (!buyer) return [];
  const email = buyer.primaryEmail?.trim().toLowerCase() || null;
  if (!buyer.contactId && !email) return [];

  const ownership = buyer.contactId
    ? email
      ? sql`(${contractGroups.contactId} = ${buyer.contactId} OR lower(${esignEnvelopes.signerEmail}) = ${email})`
      : sql`${contractGroups.contactId} = ${buyer.contactId}`
    : sql`lower(${esignEnvelopes.signerEmail}) = ${email}`;

  const rows = await db
    .select({ e: esignEnvelopes })
    .from(esignEnvelopes)
    .innerJoin(
      contractGroups,
      and(
        eq(contractGroups.id, esignEnvelopes.contractGroupId),
        eq(contractGroups.organizationId, esignEnvelopes.organizationId),
      ),
    )
    .where(
      and(
        eq(esignEnvelopes.organizationId, buyer.organizationId),
        eq(esignEnvelopes.subjectType, "contract_group"),
        ownership,
      ),
    )
    .orderBy(desc(esignEnvelopes.sentAt));
  const now = new Date();
  return rows.map(({ e }) => {
    const status = effectiveStatus(e, now);
    return {
      id: e.id,
      contractGroupId: e.contractGroupId as string, // inner join on contract_groups: never null here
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
 * session buyer's own. Returns the org to pair with the envelope id.
 */
export async function resolveBuyerEnvelopeRef(
  buyerId: string,
  envelopeId: string,
): Promise<{ envelopeId: string; organizationId: string } | null> {
  const mine = await listBuyerEnvelopes(buyerId);
  if (!mine.some((e) => e.id === envelopeId)) return null;
  const db = getDb();
  if (!db) return null;
  const [b] = await db.select({ organizationId: buyers.organizationId }).from(buyers).where(eq(buyers.id, buyerId)).limit(1);
  return b ? { envelopeId, organizationId: b.organizationId } : null;
}

/** True when a still-usable (live, not expired) or already-signed envelope exists for the group. */
export async function groupEnvelopeState(
  organizationId: string,
  contractGroupId: string,
): Promise<"live" | "signed" | null> {
  const db = getDb();
  if (!db) return null;
  const rows = await db
    .select({ status: esignEnvelopes.status, expires: esignEnvelopes.tokenExpiresAt })
    .from(esignEnvelopes)
    .where(and(eq(esignEnvelopes.organizationId, organizationId), eq(esignEnvelopes.contractGroupId, contractGroupId)));
  const now = new Date();
  if (rows.some((r) => r.status === "signed")) return "signed";
  if (rows.some((r) => LIVE.has(r.status) && r.expires > now)) return "live";
  return null;
}

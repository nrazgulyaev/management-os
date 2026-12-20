import "server-only";

import { and, asc, desc, eq } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { devCommitmentsLedger, devBankAccounts } from "@/lib/db/schema/dev-finance";
import { devInvoices } from "@/lib/db/schema/invoices";
import { vendors } from "@/lib/db/schema/site-operations";
import { devRetentionReleases, devSubcontractClaims } from "@/lib/db/schema/construction-money";
import {
  claimDisplayStatus,
  heldOf,
  max0,
  summarizeRetention,
} from "@/lib/development/construction-money/cost-control-pure";
import { payableNowMinor } from "@/lib/development/server/invoices/retention-pure";

export interface ClaimRowView {
  id: string;
  claimNumber: number;
  periodStart: string | null;
  periodEnd: string | null;
  description: string | null;
  status: string;
  displayStatus: string;
  grossMinor: string;
  retentionPercent: string;
  retentionMinor: string;
  netPayableMinor: string;
  cumulativeClaimedMinor: string;
  percentCompleteBps: number;
  invoiceId: string | null;
  invoiceNumber: string | null;
  paidMinor: string;
  payableNowMinor: string;
  retentionHeldMinor: string;
  retentionReleasedMinor: string;
  rejectionReason: string | null;
}

export interface CommitmentClaimsView {
  commitment: {
    id: string;
    code: string;
    projectId: string;
    currency: string;
    valueMinor: string;
    originalValueMinor: string;
    variationsMinor: string;
    retentionPercent: string;
    status: string;
  };
  claims: ClaimRowView[];
  totals: {
    claimedMinor: string;
    remainingClaimableMinor: string;
    withheldMinor: string;
    releasedMinor: string;
    retentionBalanceMinor: string;
    payableNowMinor: string;
  };
  releases: Array<{
    id: string;
    releaseType: string;
    amountMinor: string;
    note: string;
    createdAt: string;
  }>;
  bankAccounts: Array<{ id: string; label: string }>;
  vendors: Array<{ id: string; name: string }>;
}

export async function getCommitmentClaimsView(
  db: DB,
  organizationId: string,
  commitmentId: string,
): Promise<CommitmentClaimsView | null> {
  const [c] = await db
    .select()
    .from(devCommitmentsLedger)
    .where(and(eq(devCommitmentsLedger.id, commitmentId), eq(devCommitmentsLedger.organizationId, organizationId)))
    .limit(1);
  if (!c) return null;

  const [claimRows, releaseRows, accounts, vendorRows] = await Promise.all([
    db
      .select({ claim: devSubcontractClaims, invoice: devInvoices })
      .from(devSubcontractClaims)
      .leftJoin(
        devInvoices,
        and(eq(devInvoices.id, devSubcontractClaims.invoiceId), eq(devInvoices.organizationId, organizationId)),
      )
      .where(and(eq(devSubcontractClaims.commitmentId, c.id), eq(devSubcontractClaims.organizationId, organizationId)))
      .orderBy(asc(devSubcontractClaims.claimNumber)),
    db
      .select()
      .from(devRetentionReleases)
      .where(and(eq(devRetentionReleases.commitmentId, c.id), eq(devRetentionReleases.organizationId, organizationId)))
      .orderBy(desc(devRetentionReleases.createdAt))
      .limit(50),
    db
      .select({ id: devBankAccounts.id, name: devBankAccounts.accountName, code: devBankAccounts.accountCode })
      .from(devBankAccounts)
      .where(
        and(
          eq(devBankAccounts.organizationId, organizationId),
          eq(devBankAccounts.currency, c.amountCurrency),
          eq(devBankAccounts.isActive, true),
        ),
      )
      .orderBy(asc(devBankAccounts.accountName)),
    db
      .select({ id: vendors.id, name: vendors.legalName })
      .from(vendors)
      .where(eq(vendors.organizationId, organizationId))
      .orderBy(asc(vendors.legalName))
      .limit(500),
  ]);

  let claimed = 0n;
  let payableTotal = 0n;
  const retentionStates: Array<{ retentionMinor: bigint; releasedMinor: bigint }> = [];
  const claims: ClaimRowView[] = claimRows.map(({ claim: cl, invoice: inv }) => {
    const live = ["draft", "submitted", "approved"].includes(cl.status);
    if (live) claimed += cl.claimAmountMinor;
    const approved = cl.status === "approved" && inv;
    const paid = approved ? inv.paidMinor : 0n;
    const payNow = approved
      ? payableNowMinor({
          totalMinor: inv.totalMinor,
          paidMinor: inv.paidMinor,
          retentionMinor: inv.retentionMinor,
          retentionReleasedMinor: inv.retentionReleasedMinor,
        })
      : 0n;
    if (approved) {
      payableTotal += payNow;
      retentionStates.push({ retentionMinor: inv.retentionMinor, releasedMinor: inv.retentionReleasedMinor });
    }
    return {
      id: cl.id,
      claimNumber: cl.claimNumber,
      periodStart: cl.periodStart,
      periodEnd: cl.periodEnd,
      description: cl.description,
      status: cl.status,
      displayStatus: claimDisplayStatus({
        status: cl.status,
        totalMinor: inv ? inv.totalMinor : null,
        paidMinor: inv ? inv.paidMinor : null,
        retentionMinor: inv ? inv.retentionMinor : cl.retentionMinor,
        retentionReleasedMinor: inv ? inv.retentionReleasedMinor : 0n,
      }),
      grossMinor: cl.claimAmountMinor.toString(),
      retentionPercent: String(cl.retentionPercent),
      retentionMinor: cl.retentionMinor.toString(),
      netPayableMinor: cl.netPayableMinor.toString(),
      cumulativeClaimedMinor: cl.cumulativeClaimedMinor.toString(),
      percentCompleteBps: cl.percentCompleteBps,
      invoiceId: cl.invoiceId,
      invoiceNumber: inv?.invoiceNumber ?? null,
      paidMinor: paid.toString(),
      payableNowMinor: payNow.toString(),
      retentionHeldMinor: approved ? heldOf(inv.retentionMinor, inv.retentionReleasedMinor).toString() : "0",
      retentionReleasedMinor: approved ? inv.retentionReleasedMinor.toString() : "0",
      rejectionReason: cl.rejectionReason,
    };
  });
  const ret = summarizeRetention(retentionStates);
  return {
    commitment: {
      id: c.id,
      code: c.commitmentCode,
      projectId: c.projectId,
      currency: c.amountCurrency,
      valueMinor: c.amountOriginalMinor.toString(),
      originalValueMinor: (c.amountOriginalMinor - c.variationsOriginalMinor).toString(),
      variationsMinor: c.variationsOriginalMinor.toString(),
      retentionPercent: String(c.retentionPercent),
      status: c.status,
    },
    claims,
    totals: {
      claimedMinor: claimed.toString(),
      remainingClaimableMinor: max0(c.amountOriginalMinor - claimed).toString(),
      withheldMinor: ret.withheldMinor.toString(),
      releasedMinor: ret.releasedMinor.toString(),
      retentionBalanceMinor: ret.balanceMinor.toString(),
      payableNowMinor: payableTotal.toString(),
    },
    releases: releaseRows.map((r) => ({
      id: r.id,
      releaseType: r.releaseType,
      amountMinor: r.amountMinor.toString(),
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    })),
    bankAccounts: accounts.map((a) => ({ id: a.id, label: `${a.name} (${a.code})` })),
    vendors: vendorRows,
  };
}

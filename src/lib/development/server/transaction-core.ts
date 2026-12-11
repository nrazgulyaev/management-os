import "server-only";
import { needsFxResolution, pinnedUnitsPerUsd } from "@/lib/money/fx-pinned";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/lib/db/client";
import {
  devBankAccounts,
  devCommitmentsLedger,
  devTransactions,
} from "@/lib/db/schema/dev-finance";
import { devInvoices } from "@/lib/db/schema/invoices";
import { SUPPORTED_CURRENCIES } from "@/lib/development/constants/investor-constants";

/**
 * Core of recordTransaction, callable INSIDE a caller's transaction so a
 * bank movement can be written atomically with the business row it pays
 * (vendor bill, PO). recordTransaction (the "use server" action) is a thin
 * auth + db.transaction wrapper around this.
 */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export const recordTransactionSchema = z.object({
  bankAccountId: z.string().uuid(),
  direction: z.enum(["inflow", "outflow", "internal_transfer"]),
  categoryId: z.string().uuid().optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  unitId: z.string().uuid().optional().nullable(),
  relatedCommitmentId: z.string().uuid().optional().nullable(),
  amountMinor: z.union([z.bigint(), z.string(), z.number()]),
  currency: z.enum(SUPPORTED_CURRENCIES),
  fxRateAtTransaction: z.string().regex(/^\d+(\.\d+)?$/),
  counterpartyName: z.string().optional().nullable(),
  counterpartyContactId: z.string().uuid().optional().nullable(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().min(1),
  externalReference: z.string().optional().nullable(),
  allocationType: z
    .enum(["single_project", "multi_project", "company_overhead"])
    .default("single_project"),
  allocationMetadata: z.record(z.string(), z.number()).optional().nullable(),
  relatedDrawdownId: z.string().uuid().optional().nullable(),
  relatedDistributionId: z.string().uuid().optional().nullable(),
  /** Bill / invoice this transaction pays (0194). Set by payInvoiceInTx. */
  relatedInvoiceId: z.string().uuid().optional().nullable(),
  receiptDocumentId: z.string().uuid().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const toBig = (v: bigint | string | number): bigint =>
  typeof v === "bigint"
    ? v
    : BigInt(typeof v === "number" ? Math.trunc(v) : v);

function computeUsdMinor(
  amountMinor: bigint,
  currency: string,
  fxRate: number,
): bigint {
  const isUsdt = currency === "USDT";
  const sourceMajors = isUsdt
    ? Number(amountMinor) / 1_000_000
    : Number(amountMinor) / 100;
  const usdMajors =
    currency === "USD" ? Number(amountMinor) / 100 : sourceMajors / fxRate;
  return BigInt(Math.round(usdMajors * 100));
}

export type RecordTransactionInput = z.input<typeof recordTransactionSchema>;
export interface RecordTransactionResult {
  id: string;
  transactionCode: string;
  amountUsdMinor: string;
  newAccountBalanceMinor: string;
}

/**
 * **`recordTransaction`** — atomic. Inserts the dev_transactions row,
 * updates the bank account's `current_balance_minor` (signed by direction),
 * and — if linked to a `dev_commitments_ledger` row — recomputes that PO's
 * status (open → partially_paid → completed) based on its accumulated
 * paid total.
 *
 * Generates `transaction_code` as TXN-YYYY-NNNNNN inside the same tx.
 *
 * For multi-project allocations, validates that the metadata ratios sum
 * to 1.0 (within 0.001 tolerance) before inserting.
 */
export async function recordTransactionInTx(
  tx: Tx,
  organizationId: string,
  input: RecordTransactionInput,
): Promise<RecordTransactionResult> {
  const parsed = recordTransactionSchema.parse(input);
  const amount = toBig(parsed.amountMinor);
  if (amount <= 0n) throw new Error("amountMinor must be > 0");
  // Safety net: a non-USD amount at the placeholder rate 1 would be booked
  // 1:1 as USD (1,000,000 IDR → $1,000,000). Callers that can await resolve
  // the live/cached rate first (recordTransaction, bulk); here, inside the DB
  // transaction, fall back to the pinned rate rather than corrupt actuals.
  if (needsFxResolution(parsed.currency, parsed.fxRateAtTransaction)) {
    const pinned = pinnedUnitsPerUsd(parsed.currency);
    if (pinned === null) {
      throw new Error(
        `Enter the exchange rate for ${parsed.currency}: how many ${parsed.currency} per 1 USD.`,
      );
    }
    parsed.fxRateAtTransaction = pinned.toFixed(8);
  }
  const fxRate = Number(parsed.fxRateAtTransaction);
  if (!(fxRate > 0)) throw new Error("fxRateAtTransaction must be > 0");
  const usdAmount = computeUsdMinor(amount, parsed.currency, fxRate);

  if (parsed.allocationType === "multi_project") {
    if (!parsed.allocationMetadata) {
      throw new Error(
        "allocationMetadata required for multi_project allocations",
      );
    }
    const ratioSum = Object.values(parsed.allocationMetadata).reduce(
      (a, b) => a + Number(b),
      0,
    );
    if (Math.abs(ratioSum - 1.0) > 0.001) {
      throw new Error(
        `multi_project allocation ratios must sum to 1.0 (got ${ratioSum.toFixed(4)})`,
      );
    }
  }

    const [account] = await tx
      .select()
      .from(devBankAccounts)
      .where(
        and(
          eq(devBankAccounts.id, parsed.bankAccountId),
          eq(devBankAccounts.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!account) throw new Error("Bank account not found");
    if (parsed.relatedInvoiceId) {
      // Client-supplied via the recordTransaction RPC — must be this org's.
      const [own] = await tx
        .select({ id: devInvoices.id })
        .from(devInvoices)
        .where(
          and(
            eq(devInvoices.id, parsed.relatedInvoiceId),
            eq(devInvoices.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!own) throw new Error("Invoice not found");
    }
    if (account.currency !== parsed.currency) {
      throw new Error(
        `Currency mismatch: account is ${account.currency}, transaction is ${parsed.currency}`,
      );
    }

    // Sequential transaction_code per year
    const year = new Date(parsed.transactionDate).getFullYear();
    const [seqRow] = await tx
      .select({
        next: sql<number>`coalesce(max(
          CAST(NULLIF(regexp_replace(transaction_code, '^TXN-' || ${year} || '-', ''), '') AS INTEGER)
        ), 0)::int + 1`,
      })
      .from(devTransactions)
      .where(sql`transaction_code LIKE ${"TXN-" + year + "-%"}`);
    const seq = Number(seqRow?.next ?? 1);
    const transactionCode = `TXN-${year}-${String(seq).padStart(6, "0")}`;

    const [row] = await tx
      .insert(devTransactions)
      .values({
        organizationId,
        transactionCode,
        bankAccountId: parsed.bankAccountId,
        direction: parsed.direction,
        categoryId: parsed.categoryId ?? null,
        projectId: parsed.projectId ?? null,
        unitId: parsed.unitId ?? null,
        relatedCommitmentId: parsed.relatedCommitmentId ?? null,
        amountMinor: amount,
        currency: parsed.currency,
        amountUsdMinor: usdAmount,
        fxRateAtTransaction: parsed.fxRateAtTransaction,
        counterpartyName: parsed.counterpartyName ?? null,
        counterpartyContactId: parsed.counterpartyContactId ?? null,
        transactionDate: parsed.transactionDate,
        description: parsed.description,
        externalReference: parsed.externalReference ?? null,
        allocationType: parsed.allocationType,
        allocationMetadata: parsed.allocationMetadata ?? null,
        relatedDrawdownId: parsed.relatedDrawdownId ?? null,
        relatedDistributionId: parsed.relatedDistributionId ?? null,
        relatedInvoiceId: parsed.relatedInvoiceId ?? null,
        receiptDocumentId: parsed.receiptDocumentId ?? null,
        notes: parsed.notes ?? null,
      })
      .returning({ id: devTransactions.id });

    // Update bank account balance (signed by direction).
    const delta =
      parsed.direction === "inflow"
        ? amount
        : parsed.direction === "outflow"
          ? -amount
          : 0n; // internal_transfer: handled separately if/when introduced
    const usdDelta =
      parsed.direction === "inflow"
        ? usdAmount
        : parsed.direction === "outflow"
          ? -usdAmount
          : 0n;
    const newBalance = BigInt(account.currentBalanceMinor) + delta;
    const newUsdBalance = BigInt(account.currentBalanceUsdMinor) + usdDelta;
    await tx
      .update(devBankAccounts)
      .set({
        currentBalanceMinor: newBalance,
        currentBalanceUsdMinor: newUsdBalance,
        lastBalanceAt: new Date(),
        lastFxRate: parsed.fxRateAtTransaction,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(devBankAccounts.id, account.id),
          eq(devBankAccounts.organizationId, organizationId),
        ),
      );

    // If linked to a commitments-ledger row, recompute its status.
    if (parsed.relatedCommitmentId && parsed.direction === "outflow") {
      const [paidRow] = await tx.execute(sql`
        SELECT
          (SELECT amount_usd_minor FROM dev_commitments_ledger WHERE id = ${parsed.relatedCommitmentId})::bigint
            AS commitment_amount,
          coalesce(sum(amount_usd_minor), 0)::bigint AS paid_total
        FROM dev_transactions
        WHERE related_commitment_id = ${parsed.relatedCommitmentId}
          AND direction = 'outflow'
      `);
      const r = (paidRow ?? {}) as Record<string, unknown>;
      const commitAmt = BigInt(String(r.commitment_amount ?? "0"));
      const paid = BigInt(String(r.paid_total ?? "0"));
      let newStatus: "open" | "partially_paid" | "completed" = "open";
      if (paid >= commitAmt) newStatus = "completed";
      else if (paid > 0n) newStatus = "partially_paid";
      await tx
        .update(devCommitmentsLedger)
        .set({ status: newStatus, updatedAt: new Date() })
        .where(
          and(
            eq(devCommitmentsLedger.id, parsed.relatedCommitmentId),
            eq(devCommitmentsLedger.organizationId, organizationId),
          ),
        );
    }

    return {
      id: row.id,
      transactionCode,
      amountUsdMinor: usdAmount.toString(),
      newAccountBalanceMinor: newBalance.toString(),
    };
}

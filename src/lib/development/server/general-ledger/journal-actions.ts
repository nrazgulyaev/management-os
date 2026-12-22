"use server";

/**
 * postJournalAction — the UI entry point for the balanced journal-entry
 * composer. Wraps the existing postJournal() choke point (which validates the
 * double-entry invariants and resolves account codes) and was the missing
 * half: the GL had tables + posting + validation + trial balance from the
 * gl-foundation work, but no way for an accountant to post an entry by hand.
 *
 * Amounts arrive from the composer as major-unit strings and are converted to
 * bigint MINOR units here; postJournal + validateJournalEntry remain the
 * binding balance guarantee.
 */

import { revalidatePath } from "next/cache";
import { requireDb } from "@/lib/db/client";
import { chartOfAccounts } from "@/lib/db/schema/general-ledger";
import { STANDARD_COA } from "./chart-of-accounts";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { postJournal } from "./post-journal";
import { postFinanceToGl, type AutoPostResult } from "./auto-post";
import { postConstructionToGl, type ConstructionGlResult } from "./construction-gl";
import { JournalValidationError } from "./journal-validation";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

/**
 * Auto-post the org's posted revenue + expense sub-ledger lines into the GL
 * with the standard chart mapping (idempotent — safe to re-run).
 */
export async function postFinanceToGlAction(): Promise<AutoPostResult> {
  return userFacing(async () => {
  const organizationId = await requireOrgId();
  await requireInternalUser();
  const res = await postFinanceToGl(organizationId);
  revalidatePath("/development-os/finance/general-ledger");
  return res;
});
}

/**
 * Post construction money (vendor bills, bill payments, Dev-OS bank rows)
 * into the GL in USD. Idempotent — safe to re-run.
 */
export async function postConstructionToGlAction(): Promise<ConstructionGlResult> {
  return userFacing(async () => {
  const organizationId = await requireOrgId();
  await requireInternalUser();
  const res = await postConstructionToGl(organizationId);
  revalidatePath("/development-os/finance/general-ledger");
  return res;
});
}

/**
 * Seed the standard chart of accounts for the caller's org (idempotent:
 * existing codes are left untouched). Replaces the operator-only
 * `npm run seed:gl-coa` step for new tenants.
 */
export async function seedChartOfAccountsAction(): Promise<{ ok: true; inserted: number } | { ok: false; error: string }> {
  return userFacing(async () => {
  const organizationId = await requireOrgId();
  await requireInternalUser();
  const db = requireDb();
  const rows = await db
    .insert(chartOfAccounts)
    .values(
      STANDARD_COA.map((a) => ({
        organizationId,
        code: a.code,
        name: a.name,
        type: a.type,
        normalBalance: a.normalBalance,
        note: a.note ?? null,
      })),
    )
    .onConflictDoNothing({ target: [chartOfAccounts.organizationId, chartOfAccounts.code] })
    .returning({ id: chartOfAccounts.id });
  revalidatePath("/development-os/finance/general-ledger");
  return { ok: true, inserted: rows.length };
});
}

export interface ComposerLineInput {
  accountCode: string;
  /** major units, e.g. "1500.00" — exactly one of debit/credit is filled. */
  debit: string;
  credit: string;
  lineMemo?: string;
}

export interface ComposerInput {
  entryDate: string; // YYYY-MM-DD
  currency: string;
  memo?: string;
  lines: ComposerLineInput[];
}

function toMinor(s: string): bigint {
  const n = Number(s);
  if (!s || !Number.isFinite(n) || n <= 0) return 0n;
  return BigInt(Math.round(n * 100));
}

export async function postJournalAction(
  input: ComposerInput,
): Promise<{ ok: boolean; entryId?: string; error?: string }> {
  return userFacing(async () => {
  const organizationId = await requireOrgId();
  const ctx = await requireInternalUser();

  try {
    const res = await postJournal({
      organizationId,
      entryDate: input.entryDate,
      currency: (input.currency || "USD").toUpperCase(),
      memo: input.memo?.trim() || undefined,
      createdBy: ctx.appUser?.id ?? undefined,
      lines: input.lines
        .filter((l) => l.accountCode)
        .map((l) => {
          const debitMinor = toMinor(l.debit);
          const creditMinor = toMinor(l.credit);
          return {
            accountCode: l.accountCode,
            debitMinor: debitMinor > 0n ? debitMinor : undefined,
            creditMinor: creditMinor > 0n ? creditMinor : undefined,
            lineMemo: l.lineMemo?.trim() || undefined,
          };
        }),
    });
    revalidatePath("/development-os/finance/general-ledger");
    return { ok: true, entryId: res.entryId };
  } catch (e) {
    if (e instanceof JournalValidationError) return { ok: false, error: e.message };
    return {
      ok: false,
      error: errorText(e, "Failed to post journal entry."),
    };
  }
});
}

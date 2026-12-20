import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import type { PayoutBlockerInput } from "./payout-blockers-pure";

/**
 * Loads the state the "Why isn't this paid yet?" panel needs. EVERY read is
 * scoped to `organizationId` (statement, lines, batches, owner payout methods
 * via owners.organization_id). Returns null when the statement is not in the org.
 */
export async function loadPayoutBlockerInput(
  organizationId: string,
  statementId: string,
): Promise<PayoutBlockerInput | null> {
  const db = getDb();
  if (!db) return null;

  const [st] = rowsOf<{
    status: string;
    owner_state: string;
    net: string;
    currency: string;
    owner_id: string;
    period_label: string | null;
    period_status: string | null;
  }>(
    await db.execute(sql`
      SELECT s.status, s.owner_state, s.net_payout_minor::text AS net, s.currency, s.owner_id::text AS owner_id,
             p.label AS period_label, p.status AS period_status
        FROM owner_statements s
        LEFT JOIN statement_periods p ON p.id = s.period_id
       WHERE s.id = ${statementId} AND s.organization_id = ${organizationId}
       LIMIT 1`),
  );
  if (!st) return null;

  const lines = rowsOf<{
    id: string; status: string; amount: string; currency: string;
    payout_method_id: string | null; payout_batch_id: string | null; scheduled_for: string | null;
  }>(
    await db.execute(sql`
      SELECT pl.id::text AS id, pl.status, pl.amount_minor::text AS amount, pl.currency,
             pl.payout_method_id::text AS payout_method_id, pl.payout_batch_id::text AS payout_batch_id,
             pl.scheduled_for::text AS scheduled_for
        FROM payout_lines pl
       WHERE pl.statement_id = ${statementId} AND pl.organization_id = ${organizationId}
       ORDER BY pl.created_at`),
  );

  const batchIds = [...new Set(lines.map((l) => l.payout_batch_id).filter((x): x is string => !!x))];
  const batches = batchIds.length
    ? rowsOf<{ id: string; code: string; status: string; currency: string; pending: string }>(
        await db.execute(sql`
          SELECT b.id::text AS id, b.batch_code AS code, b.status, b.currency,
                 (SELECT count(*) FROM payout_lines x
                   WHERE x.payout_batch_id = b.id AND x.organization_id = ${organizationId}
                     AND x.status = 'pending')::text AS pending
            FROM payout_batches b
           WHERE b.organization_id = ${organizationId}
             AND b.id IN (${sql.join(batchIds.map((id) => sql`${id}::uuid`), sql`, `)})`),
      )
    : [];

  const methods = rowsOf<{ id: string; currency: string }>(
    await db.execute(sql`
      SELECT m.id::text AS id, m.currency
        FROM payout_methods m
        JOIN owners o ON o.id = m.owner_id AND o.organization_id = ${organizationId}
       WHERE m.owner_id = ${st.owner_id}`),
  );

  return {
    statementId,
    statement: {
      status: st.status,
      ownerState: st.owner_state,
      netPayoutMinor: Number(st.net),
      currency: st.currency,
      ownerId: st.owner_id,
    },
    period: st.period_label ? { label: st.period_label, status: st.period_status ?? "open" } : null,
    lines: lines.map((l) => ({
      id: l.id,
      status: l.status,
      amountMinor: Number(l.amount),
      currency: l.currency,
      payoutMethodId: l.payout_method_id,
      payoutBatchId: l.payout_batch_id,
      scheduledFor: l.scheduled_for,
    })),
    batches: batches.map((b) => ({ id: b.id, code: b.code, status: b.status, currency: b.currency, pendingLineCount: Number(b.pending) })),
    ownerPayoutMethods: methods,
    today: new Date().toISOString().slice(0, 10),
  };
}

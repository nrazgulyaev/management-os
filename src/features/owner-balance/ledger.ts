import "server-only";

import { eq, sql } from "drizzle-orm";
import { rowsOf, type DB } from "@/lib/db/client";
import { ownerBalanceEntries, ownerStatements } from "@/lib/db/schema/finance";
import { owners } from "@/lib/db/schema/ownership";
import { baliDate } from "@/lib/stay-dates";
import { statementCredit, withdrawalRefusal, type OwnerBalance } from "./balance-pure";

/**
 * Everything that changes or checks an owner's balance. The writers run inside the
 * caller's transaction and lock the owner first, so two people cannot spend the same
 * money at once.
 */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export async function lockOwner(tx: Tx, ownerId: string): Promise<void> {
  await tx.select({ id: owners.id }).from(owners).where(eq(owners.id, ownerId)).for("update");
}

/** Balances per owner and currency. Without `ownerId`: every owner of the company that has any. */
export async function loadBalances(db: DB | Tx, organizationId: string, ownerId?: string): Promise<(OwnerBalance & { ownerId: string })[]> {
  const only = ownerId ? sql`AND x.owner_id = ${ownerId}::uuid` : sql``;
  const rows = rowsOf<{ owner_id: string; currency: string; balance: string; held: string; reserved: string }>(
    await db.execute(sql`
      SELECT q.owner_id::text AS owner_id, q.currency,
             sum(q.balance)::text AS balance, sum(q.held)::text AS held, sum(q.reserved)::text AS reserved
        FROM (
          SELECT x.owner_id, x.currency, x.amount_minor AS balance, 0 AS held, 0 AS reserved
            FROM owner_balance_entries x
           WHERE x.organization_id = ${organizationId}::uuid ${only}
          UNION ALL
          SELECT x.owner_id, x.currency, 0, greatest(sum(x.amount_minor), 0), 0
            FROM owner_balance_entries x
            JOIN owner_statements s ON s.id = x.statement_id
           WHERE x.organization_id = ${organizationId}::uuid ${only}
             AND (s.owner_state = 'disputed' OR s.status = 'disputed')
           GROUP BY x.owner_id, x.currency, x.statement_id
          UNION ALL
          SELECT x.owner_id, x.currency, 0, 0, x.amount_minor
            FROM payout_lines x
           WHERE x.organization_id = ${organizationId}::uuid ${only}
             AND x.on_balance AND x.status IN ('pending', 'approved', 'failed')
        ) q
       GROUP BY q.owner_id, q.currency
       ORDER BY q.currency`),
  );
  return rows.map((r) => ({
    ownerId: r.owner_id,
    currency: r.currency,
    balanceMinor: BigInt(r.balance),
    heldMinor: BigInt(r.held),
    reservedMinor: BigInt(r.reserved),
  }));
}

export async function balanceIn(db: DB | Tx, organizationId: string, ownerId: string, currency: string): Promise<OwnerBalance> {
  const all = await loadBalances(db, organizationId, ownerId);
  return all.find((b) => b.currency === currency) ?? { currency, balanceMinor: 0n, heldMinor: 0n, reservedMinor: 0n };
}

/**
 * Brings the balance in line with the statement: sent adds its net, voided or replaced
 * takes it back. A statement that never touched the balance stays off it unless `open`
 * (its first sending). Safe to call again: only the difference is written.
 */
export async function syncStatementToBalance(
  tx: Tx,
  statementId: string,
  opts: { open?: boolean; actorUserId?: string | null } = {},
): Promise<void> {
  const [ref] = await tx.select({ ownerId: ownerStatements.ownerId }).from(ownerStatements).where(eq(ownerStatements.id, statementId));
  if (!ref) return;
  await lockOwner(tx, ref.ownerId);
  const [s] = await tx.select().from(ownerStatements).where(eq(ownerStatements.id, statementId));
  if (!s?.organizationId) return;
  const posted = new Map(
    rowsOf<{ currency: string; total: string }>(
      await tx.execute(sql`
        SELECT currency, sum(amount_minor)::text AS total FROM owner_balance_entries
         WHERE statement_id = ${statementId}::uuid GROUP BY currency`),
    ).map((r) => [r.currency, BigInt(r.total)]),
  );
  if (posted.size === 0 && !opts.open) return;
  const wanted = new Map<string, bigint>([...posted.keys()].map((c) => [c, 0n]));
  wanted.set(s.currency, statementCredit(s));
  const rows = [...wanted]
    .map(([currency, want]) => ({ currency, amountMinor: want - (posted.get(currency) ?? 0n) }))
    .filter((r) => r.amountMinor !== 0n);
  if (rows.length === 0) return;
  await tx.insert(ownerBalanceEntries).values(
    rows.map((r) => ({
      ...r,
      organizationId: s.organizationId!,
      ownerId: s.ownerId,
      kind: "statement",
      statementId,
      entryDate: baliDate(),
      createdBy: opts.actorUserId ?? null,
    })),
  );
}

/** True when the statement's money is on the balance now. */
export async function isOnBalance(db: DB | Tx, statementId: string): Promise<boolean> {
  const [r] = rowsOf<{ total: string | null }>(
    await db.execute(sql`SELECT sum(amount_minor)::text AS total FROM owner_balance_entries WHERE statement_id = ${statementId}::uuid`),
  );
  return BigInt(r?.total ?? "0") !== 0n;
}

/** May this new or reopened withdrawal be reserved? Call after `lockOwner`. */
export async function reserveRefusal(tx: Tx, organizationId: string, ownerId: string, amountMinor: bigint, currency: string) {
  const b = await balanceIn(tx, organizationId, ownerId, currency);
  return withdrawalRefusal(amountMinor, b.balanceMinor - b.heldMinor - b.reservedMinor, currency);
}

/**
 * The balance can fall after a withdrawal was asked for (a voided statement, a month of
 * bills), so approval and payment check it again. `others` are payouts approved earlier.
 */
export async function releaseRefusal(
  tx: Tx,
  organizationId: string,
  ownerId: string,
  amountMinor: bigint,
  currency: string,
  otherApprovedMinor = 0n,
) {
  const b = await balanceIn(tx, organizationId, ownerId, currency);
  return withdrawalRefusal(amountMinor, b.balanceMinor - b.heldMinor - otherApprovedMinor, currency);
}

/** A paid payout leaves the balance. */
export async function postPayout(
  tx: Tx,
  line: { id: string; organizationId: string; ownerId: string; amountMinor: bigint; currency: string },
  actorUserId: string | null,
): Promise<void> {
  await tx.insert(ownerBalanceEntries).values({
    organizationId: line.organizationId,
    ownerId: line.ownerId,
    kind: "payout",
    amountMinor: -line.amountMinor,
    currency: line.currency,
    payoutLineId: line.id,
    entryDate: baliDate(),
    createdBy: actorUserId,
  });
}

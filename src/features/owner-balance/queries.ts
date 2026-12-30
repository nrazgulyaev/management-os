import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf, type DB } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { getOwnerOrgId } from "@/features/owner-portal/owner-context";
import { loadBalances, type Tx } from "./ledger";
import { BILL_TYPES, withRunningBalance, type BalanceEntryView, type OwnerBalance } from "./balance-pure";

export interface MonthlyBills {
  ownerId: string;
  currency: string;
  /** Average month of utilities over the last statements that had any. */
  billsMinor: bigint;
  months: number;
}

/** What the villas usually cost in utilities per month, from the last three such months of sent statements. */
export async function loadMonthlyBills(db: DB | Tx, organizationId: string, ownerId?: string): Promise<MonthlyBills[]> {
  const types = sql.join(BILL_TYPES.flatMap((t) => [sql`${t}`, sql`${`${t} (shared)`}`]), sql`, `);
  const rows = rowsOf<{ owner_id: string; currency: string; bills: string; months: string }>(
    await db.execute(sql`
      SELECT owner_id::text AS owner_id, currency, round(avg(total))::bigint::text AS bills, count(*)::text AS months
        FROM (
          SELECT s.owner_id, l.currency, s.period_month, -sum(l.amount_minor) AS total,
                 row_number() OVER (PARTITION BY s.owner_id, l.currency ORDER BY s.period_month DESC) AS n
            FROM owner_statements s
            JOIN statement_lines l ON l.statement_id = s.id
           WHERE s.organization_id = ${organizationId}::uuid
             AND ${ownerId ? sql`s.owner_id = ${ownerId}::uuid` : sql`true`}
             AND s.status IN ('sent', 'paid', 'disputed') AND s.owner_state <> 'superseded'
             AND l.line_type = 'expense' AND lower(l.category) IN (${types})
           GROUP BY s.owner_id, l.currency, s.period_month
        ) m
       WHERE n <= 3 AND total > 0
       GROUP BY owner_id, currency`),
  );
  return rows.map((r) => ({ ownerId: r.owner_id, currency: r.currency, billsMinor: BigInt(r.bills), months: Number(r.months) }));
}

const KIND_TITLE: Record<string, string> = { top_up: "Top-up received", opening: "Opening balance", correction: "Correction" };

async function loadEntries(db: DB, organizationId: string, ownerId: string): Promise<BalanceEntryView[]> {
  const rows = rowsOf<{
    id: string; kind: string; amount: string; currency: string; day: string; note: string | null;
    statement_id: string | null; period: string | null; villa: string | null; credit_no: string; reference: string | null;
  }>(
    await db.execute(sql`
      SELECT e.id::text AS id, e.kind, e.amount_minor::text AS amount, e.currency, e.entry_date::text AS day, e.note,
             e.statement_id::text AS statement_id, p.label AS period, v.unit_code AS villa, l.reference,
             row_number() OVER (PARTITION BY e.statement_id ORDER BY e.created_at, e.id)::text AS credit_no
        FROM owner_balance_entries e
        LEFT JOIN owner_statements s ON s.id = e.statement_id
        LEFT JOIN statement_periods p ON p.id = s.period_id
        LEFT JOIN villas v ON v.id = s.villa_id
        LEFT JOIN payout_lines l ON l.id = e.payout_line_id
       WHERE e.organization_id = ${organizationId}::uuid AND e.owner_id = ${ownerId}::uuid
       ORDER BY e.entry_date, e.created_at, e.id`),
  );
  return withRunningBalance(
    rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      amountMinor: BigInt(r.amount),
      currency: r.currency,
      date: r.day,
      title:
        r.kind === "statement"
          ? `${r.credit_no === "1" ? "Statement" : "Statement changed"}: ${[r.period, r.villa].filter(Boolean).join(", ")}`
          : r.kind === "payout"
            ? "Withdrawal paid"
            : (KIND_TITLE[r.kind] ?? r.kind),
      note: r.kind === "payout" ? r.reference : r.note,
      statementId: r.statement_id,
    })),
  );
}

export interface WithdrawalView {
  id: string;
  amountMinor: bigint;
  currency: string;
  status: string;
  askedOn: string | null;
  scheduledFor: string | null;
  ownerNote: string | null;
  declineReason: string | null;
  /** The owner asked for it and may still call it off. */
  canCancel: boolean;
}

export interface OwnerMoney {
  balances: OwnerBalance[];
  bills: MonthlyBills[];
  entries: BalanceEntryView[];
  /** Not paid yet, and the latest ones that were declined. */
  withdrawals: WithdrawalView[];
}

async function loadOwnerMoney(db: DB, organizationId: string, ownerId: string): Promise<OwnerMoney> {
  const [balances, bills, entries, lines] = await Promise.all([
    loadBalances(db, organizationId, ownerId),
    loadMonthlyBills(db, organizationId, ownerId),
    loadEntries(db, organizationId, ownerId),
    db.execute(sql`
      SELECT id::text AS id, amount_minor::text AS amount, currency, status,
             (requested_at AT TIME ZONE 'Asia/Makassar')::date::text AS asked_on, scheduled_for::text AS scheduled_for,
             owner_note, decline_reason
        FROM payout_lines
       WHERE organization_id = ${organizationId}::uuid AND owner_id = ${ownerId}::uuid AND on_balance
         AND (status IN ('pending', 'approved', 'failed')
              OR (status = 'cancelled' AND decline_reason IS NOT NULL AND updated_at > now() - interval '30 days'))
       ORDER BY created_at DESC
       LIMIT 50`),
  ]);
  return {
    balances,
    bills,
    entries,
    withdrawals: rowsOf<{
      id: string; amount: string; currency: string; status: string; asked_on: string | null; scheduled_for: string | null;
      owner_note: string | null; decline_reason: string | null;
    }>(lines).map((l) => ({
      id: l.id,
      amountMinor: BigInt(l.amount),
      currency: l.currency,
      status: l.status,
      askedOn: l.asked_on,
      scheduledFor: l.scheduled_for,
      ownerNote: l.owner_note,
      declineReason: l.decline_reason,
      canCancel: l.status === "pending" && l.asked_on !== null,
    })),
  };
}

/** For the finance team: one owner of the caller's company. Null when the owner is not theirs. */
export async function getOwnerMoney(ownerId: string): Promise<(OwnerMoney & { ownerName: string }) | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const [owner] = rowsOf<{ name: string }>(
    await db.execute(sql`SELECT display_name AS name FROM owners WHERE id = ${ownerId}::uuid AND organization_id = ${organizationId}::uuid`),
  );
  return owner ? { ownerName: owner.name, ...(await loadOwnerMoney(db, organizationId, ownerId)) } : null;
}

export interface TopUpDetails {
  legalName: string | null;
  bankName: string | null;
  accountName: string | null;
  accountNumber: string | null;
  swift: string | null;
}

export interface MyMoney extends OwnerMoney {
  /** Where withdrawals go: "BCA ••••4471". Null = no payout account yet. */
  payoutAccount: string | null;
  /** Null until the company fills in its bank details. */
  topUp: TopUpDetails | null;
}

/** For the owner's cabinet. `ownerId` comes from the signed-in owner context, never from the page address. */
export async function getMyMoney(ownerId: string): Promise<MyMoney | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await getOwnerOrgId(ownerId);
  if (!organizationId) return null;
  const [money, method, bank] = await Promise.all([
    loadOwnerMoney(db, organizationId, ownerId),
    db.execute(sql`
      SELECT coalesce(nullif(bank_name, ''), account_label) AS name, account_last4 AS last4
        FROM payout_methods WHERE owner_id = ${ownerId}::uuid
       ORDER BY is_default DESC, updated_at DESC LIMIT 1`),
    db.execute(sql`
      SELECT legal_name, bank_name, bank_account_name, bank_account_number, bank_swift
        FROM org_invoice_settings WHERE organization_id = ${organizationId}::uuid LIMIT 1`),
  ]);
  const [m] = rowsOf<{ name: string; last4: string | null }>(method);
  const [b] = rowsOf<{
    legal_name: string | null; bank_name: string | null; bank_account_name: string | null;
    bank_account_number: string | null; bank_swift: string | null;
  }>(bank);
  return {
    ...money,
    payoutAccount: m ? [m.name, m.last4 && `••••${m.last4}`].filter(Boolean).join(" ") : null,
    topUp: b?.bank_account_number
      ? {
          legalName: b.legal_name,
          bankName: b.bank_name,
          accountName: b.bank_account_name,
          accountNumber: b.bank_account_number,
          swift: b.bank_swift,
        }
      : null,
  };
}

export interface OwnerBalanceRow {
  ownerId: string;
  ownerName: string;
  email: string | null;
  villas: { id: string; code: string }[];
  balances: OwnerBalance[];
  bills: MonthlyBills[];
  /** Withdrawals the owner asked for that wait for an answer. */
  asked: number;
}

export async function listOwnerBalances(): Promise<OwnerBalanceRow[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const [owners, balances, bills] = await Promise.all([
    db.execute(sql`
      SELECT o.id::text AS id, o.display_name AS name, o.email,
             coalesce((SELECT json_agg(json_build_object('id', v.id, 'code', v.unit_code) ORDER BY v.unit_code)
                         FROM (SELECT DISTINCT villa_id FROM ownership_shares WHERE owner_id = o.id AND status = 'active') os
                         JOIN villas v ON v.id = os.villa_id), '[]'::json) AS villas,
             (SELECT count(*) FROM payout_lines l
               WHERE l.owner_id = o.id AND l.organization_id = ${organizationId}::uuid
                 AND l.on_balance AND l.requested_at IS NOT NULL AND l.status = 'pending')::text AS asked
        FROM owners o
       WHERE o.organization_id = ${organizationId}::uuid
         AND (o.status <> 'archived' OR EXISTS (SELECT 1 FROM owner_balance_entries e WHERE e.owner_id = o.id))
       ORDER BY o.display_name`),
    loadBalances(db, organizationId),
    loadMonthlyBills(db, organizationId),
  ]);
  return rowsOf<{ id: string; name: string; email: string | null; villas: { id: string; code: string }[]; asked: string }>(owners).map((o) => ({
    ownerId: o.id,
    ownerName: o.name,
    email: o.email,
    villas: o.villas,
    balances: balances.filter((b) => b.ownerId === o.id),
    bills: bills.filter((b) => b.ownerId === o.id),
    asked: Number(o.asked),
  }));
}

import { formatMoneyMinor } from "@/lib/money";

/** The arithmetic of an owner's balance: no database, so it can be tested on its own. */

export interface OwnerBalance {
  currency: string;
  /** Sum of all entries. Below zero = the owner owes the company. */
  balanceMinor: bigint;
  /** Money of statements the owner disputes: it waits until the dispute is settled. */
  heldMinor: bigint;
  /** Withdrawals asked for or approved, not paid yet. */
  reservedMinor: bigint;
}

/** Expense types that count as the villa's monthly bills. */
export const BILL_TYPES = ["utilities", "electricity", "water", "internet", "gas", "utility_payment", "service_charge"] as const;

/** What a statement should have put on the balance in its present state. */
export function statementCredit(s: { status: string; ownerState: string; netPayoutMinor: bigint }): bigint {
  if (s.ownerState === "superseded") return 0n;
  return ["sent", "paid", "disputed"].includes(s.status) ? s.netPayoutMinor : 0n;
}

/** The most the owner can withdraw now. */
export function availableMinor(b: Pick<OwnerBalance, "balanceMinor" | "heldMinor" | "reservedMinor">): bigint {
  const free = b.balanceMinor - b.heldMinor - b.reservedMinor;
  return free > 0n ? free : 0n;
}

export const topUpMinor = (balanceMinor: bigint): bigint => (balanceMinor < 0n ? -balanceMinor : 0n);

/** Why `amountMinor` cannot leave the balance, or null. `freeMinor` is what may still go out. */
export function withdrawalRefusal(amountMinor: bigint, freeMinor: bigint, currency: string): string | null {
  if (amountMinor <= 0n) return "Enter an amount above zero.";
  if (amountMinor <= freeMinor) return null;
  return freeMinor > 0n
    ? `The balance allows no more than ${formatMoneyMinor(freeMinor, currency)}.`
    : "There is no money on the balance to withdraw.";
}

export interface BillsAdvice {
  /** What stays free after the withdrawal. */
  leftMinor: bigint;
  /** How much next month's bills lack; null while the usual bills are unknown. */
  shortMinor: bigint | null;
  /** The largest amount that still leaves enough for the bills. */
  safeMinor: bigint;
}

/** Null when enough stays for next month's bills. It warns, it never blocks. */
export function billsAdvice(amountMinor: bigint, freeMinor: bigint, billsMinor: bigint | null): BillsAdvice | null {
  const leftMinor = freeMinor - amountMinor;
  if (amountMinor <= 0n || leftMinor < 0n) return null;
  if (billsMinor === null) return leftMinor === 0n ? { leftMinor, shortMinor: null, safeMinor: 0n } : null;
  if (leftMinor >= billsMinor) return null;
  return {
    leftMinor,
    shortMinor: billsMinor - leftMinor,
    safeMinor: freeMinor > billsMinor ? freeMinor - billsMinor : 0n,
  };
}

/** How the office records money by hand; the sign follows from the choice. */
export const RECORD_KINDS = {
  top_up: { kind: "top_up", sign: 1n, label: "The owner topped up the balance" },
  owed_to_owner: { kind: "opening", sign: 1n, label: "Opening balance: we owe the owner" },
  owed_by_owner: { kind: "opening", sign: -1n, label: "Opening balance: the owner owes us" },
  add: { kind: "correction", sign: 1n, label: "Correction: add" },
  take_off: { kind: "correction", sign: -1n, label: "Correction: take off" },
} as const;
export type RecordKind = keyof typeof RECORD_KINDS;

export interface BalanceEntryView {
  id: string;
  kind: string;
  amountMinor: bigint;
  currency: string;
  date: string;
  title: string;
  note: string | null;
  statementId: string | null;
  /** The balance after this entry, in its currency. */
  afterMinor: bigint;
}

/** Entries come oldest first; the newest is shown first. */
export function withRunningBalance(rows: Omit<BalanceEntryView, "afterMinor">[]): BalanceEntryView[] {
  const sums = new Map<string, bigint>();
  return rows
    .map((r) => {
      const afterMinor = (sums.get(r.currency) ?? 0n) + r.amountMinor;
      sums.set(r.currency, afterMinor);
      return { ...r, afterMinor };
    })
    .reverse();
}

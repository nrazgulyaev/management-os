import "server-only";

import { listVillas } from "@/features/villas/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate } from "@/lib/stay-dates";
import { classifyReadingFreshness, classifyUtilityBalance, type UtilityRiskLevel } from "./risk-pure";
import { detectSpike, monthlyConsumption, type SpikeFlag } from "./rollup-pure";
import { listLatestReadings, listOrgMeterReadings, listOrgUtilityBills, listUtilityAccounts, type OrgUtilityBillRow, type UtilityAccountRow } from "./services";
import { hasMeter, isOpenBill } from "./words";

export interface AccountNow extends UtilityAccountRow {
  /** Name of the villa, or of the complex when the account is shared. */
  place: string;
  readAt: string | null;
  meterValue: number | null;
  balanceMinor: number | null;
  balance: UtilityRiskLevel;
  /** Nobody has read the meter for a month or longer. */
  stale: boolean;
  jump: SpikeFlag | null;
  bills: OrgUtilityBillRow[];
  /** Bills to pay this month, paid or not. */
  thisMonth: OrgUtilityBillRow[];
}

/** Every active account with its last reading, its bills and what is wrong with it. */
export async function loadUtilities(billMonths = 2) {
  const [accounts, latest, meters, bills, villas] = await Promise.all([
    listUtilityAccounts({ status: "active" }),
    listLatestReadings(),
    listOrgMeterReadings({ sinceMonths: 4 }),
    listOrgUtilityBills({ sinceMonths: billMonths }),
    listVillas(),
  ]);
  const today = baliDate();
  const names = new Map(villas.map((v) => [v.id, v.name || v.unitCode]));
  const list = <T extends { utilityAccountId: string }>(rows: T[]) => {
    const by = new Map<string, T[]>();
    for (const r of rows) by.set(r.utilityAccountId, [...(by.get(r.utilityAccountId) ?? []), r]);
    return by;
  };
  const metersOf = list(meters);
  const billsOf = list(bills);
  const rows: AccountNow[] = accounts.map((a) => {
    const last = latest.get(a.id);
    const own = billsOf.get(a.id) ?? [];
    return {
      ...a,
      place: (a.villaId && (names.get(a.villaId) ?? a.villaCode)) || a.projectName || "Whole company",
      readAt: last?.readAt ?? null,
      meterValue: last?.meterValue ?? null,
      balanceMinor: last?.balanceMinor ?? null,
      balance: classifyUtilityBalance(last?.balanceMinor ?? null, a),
      stale: hasMeter(a) && classifyReadingFreshness({ lastReadingAt: last?.readAt ?? null, staleAfterDays: 30 }) !== "ok",
      jump: detectSpike(monthlyConsumption(metersOf.get(a.id) ?? [])),
      bills: own,
      thisMonth: own.filter((b) => b.dueDate.slice(0, 7) === today.slice(0, 7)),
    };
  });
  const photos = await getVillaHeroUrls([...new Set(rows.flatMap((a) => (a.villaId ? [a.villaId] : [])))]).catch((): Record<string, string> => ({}));
  return { accounts: rows, photos, names, today, openBills: rows.flatMap((a) => a.bills.filter(isOpenBill)) };
}

export function sums(items: { amountMinor: number | null; currency: string | null }[]): { currency: string; minor: bigint }[] {
  const by = new Map<string, bigint>();
  for (const i of items) if (i.amountMinor !== null) by.set(i.currency ?? "IDR", (by.get(i.currency ?? "IDR") ?? 0n) + BigInt(i.amountMinor));
  return [...by].map(([currency, minor]) => ({ currency, minor }));
}

export const usual = (accounts: UtilityAccountRow[]) => sums(accounts.map((a) => ({ amountMinor: a.averageMonthlyCostMinor, currency: a.currency })));

import "server-only";

/** Owners with how long they are with us and their average payout a month this year. */

import { listOwnersForCrm, listOwnershipShares, type OwnerCrmRow } from "./services";
import type { WithSource } from "@/features/types";

export interface OwnerIntelRow extends OwnerCrmRow {
  /** Years since the owner's earliest ownership share started; null when unknown. */
  tenureYears: number | null;
  /** YTD net payout averaged over the months that have passed. */
  monthlyRunRateMinor: bigint;
}

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

function tenureFromStarts(starts: string[]): number | null {
  if (starts.length === 0) return null;
  const earliest = starts.reduce((a, b) => (a < b ? a : b));
  const ms = Date.now() - new Date(earliest).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return ms / MS_PER_YEAR;
}

export async function listOwnerIntel(): Promise<WithSource<OwnerIntelRow>[]> {
  const [crm, shares] = await Promise.all([listOwnersForCrm(), listOwnershipShares()]);

  const startsByOwner = new Map<string, string[]>();
  for (const s of shares) {
    if (!s.startsOn) continue;
    const list = startsByOwner.get(s.ownerId) ?? [];
    list.push(s.startsOn);
    startsByOwner.set(s.ownerId, list);
  }

  const monthsElapsed = Math.max(1, new Date().getUTCMonth() + 1);

  return crm.map((o) => ({
    ...o,
    tenureYears: tenureFromStarts(startsByOwner.get(o.id) ?? []),
    monthlyRunRateMinor: o.ytdNetMinor / BigInt(monthsElapsed),
  }));
}

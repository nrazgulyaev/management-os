/**
 * Pinned fallback FX rates — UNITS of currency per 1 USD. Pure (no I/O) so it
 * can be used inside DB transactions and in tests. The live/cached rate lives
 * in features/integrations/fx-service.ts, which falls back to these.
 */
export const PINNED_USD_RATES: Record<string, number> = {
  IDR: 15_800,
  EUR: 0.92,
  SGD: 1.35,
  RUB: 90,
  CNY: 7.2,
  USDT: 1.0,
};

/** Currencies whose USD rate is legitimately 1. */
const USD_PEGGED = new Set(["USD", "USDT"]);

/**
 * True when a non-USD amount carries the placeholder rate 1 — e.g. 1,000,000
 * IDR would be booked as 1,000,000 USD. Such a rate must be resolved.
 */
export function needsFxResolution(currency: string, fxRate: string | number): boolean {
  if (USD_PEGGED.has(currency.toUpperCase())) return false;
  return Number(fxRate) === 1;
}

export function pinnedUnitsPerUsd(currency: string): number | null {
  return PINNED_USD_RATES[currency.toUpperCase()] ?? null;
}

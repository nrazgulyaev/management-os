export function money(minor: bigint, currency: string): string {
  return `${currency} ${(Number(minor) / 100).toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;
}

/** For the big figures, short enough to stay on one line. */
export function shortMoney(minor: bigint, currency: string): string {
  return `${currency} ${new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: minor >= 1_000_000_000n ? 1 : 2 }).format(Number(minor) / 100).toUpperCase()}`;
}

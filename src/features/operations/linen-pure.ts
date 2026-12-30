/** Linen kinds and counting. Shared by the phone and the office. */

export const LINEN = {
  sheet: ["Sheets", "Seprai"],
  duvet_cover: ["Duvet covers", "Sarung duvet"],
  pillowcase: ["Pillowcases", "Sarung bantal"],
  bath_towel: ["Bath towels", "Handuk mandi"],
  hand_towel: ["Hand towels", "Handuk kecil"],
  pool_towel: ["Pool towels", "Handuk kolam"],
  bath_mat: ["Bath mats", "Keset"],
  other: ["Other", "Lainnya"],
} as const;
export type LinenKind = keyof typeof LINEN;
export const LINEN_KINDS = Object.keys(LINEN) as LinenKind[];
export type LinenCount = Partial<Record<LinenKind, number>>;

export const linenWord = (kind: LinenKind, lang: "id" | "en") => LINEN[kind][lang === "id" ? 1 : 0];
export const linenTotal = (c: LinenCount) => LINEN_KINDS.reduce((n, k) => n + (c[k] ?? 0), 0);

/** What did not come back. More than was sent is not a loss. */
export function linenMissing(sent: LinenCount, back: LinenCount): LinenCount {
  const out: LinenCount = {};
  for (const k of LINEN_KINDS) {
    const n = (sent[k] ?? 0) - (back[k] ?? 0);
    if (n > 0) out[k] = n;
  }
  return out;
}

export const linenWords = (c: LinenCount, lang: "id" | "en" = "en") =>
  LINEN_KINDS.filter((k) => (c[k] ?? 0) > 0)
    .map((k) => `${c[k]} ${linenWord(k, lang).toLowerCase()}`)
    .join(", ");

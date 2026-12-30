/** Air conditioners of a villa, counted by kind. The service charge is worked out from these. */

export const AC_KINDS = {
  split: "Wall split",
  multi_split: "Multi split",
  cassette: "Ceiling cassette",
  ducted: "Ducted",
} as const;

export type AcKind = keyof typeof AC_KINDS;
export type AcCount = { kind: AcKind; units: number };
export const AC_KEYS = Object.keys(AC_KINDS) as AcKind[];
export const AC_MAX = 200;

export type AcReading = { ok: true; units: AcCount[] } | { ok: false; error: string };

/** Form values by kind. Empty or 0 = none of this kind. */
export function readAc(input: Partial<Record<AcKind, unknown>>): AcReading {
  const units: AcCount[] = [];
  for (const kind of AC_KEYS) {
    const raw = String(input[kind] ?? "").trim();
    if (raw === "") continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > AC_MAX) return { ok: false, error: `${AC_KINDS[kind]}: enter a whole number up to ${AC_MAX}.` };
    if (n > 0) units.push({ kind, units: n });
  }
  return { ok: true, units };
}

export const acTotal = (list: readonly AcCount[]) => list.reduce((n, a) => n + a.units, 0);

/** "4: 3 wall split, 1 ceiling cassette"; null when nobody has counted them. */
export function acText(list: readonly AcCount[]): string | null {
  if (list.length === 0) return null;
  const parts = [...list].sort((a, b) => AC_KEYS.indexOf(a.kind) - AC_KEYS.indexOf(b.kind)).map((a) => `${a.units} ${AC_KINDS[a.kind].toLowerCase()}`);
  return parts.length === 1 ? parts[0] : `${acTotal(list)}: ${parts.join(", ")}`;
}

/** "185,5" → "185.50"; null when empty; undefined when it is not an area. */
export function readArea(raw: string): string | null | undefined {
  const s = raw.trim().replace(",", ".");
  if (s === "") return null;
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(s) || Number(s) <= 0) return undefined;
  return Number(s).toFixed(2);
}

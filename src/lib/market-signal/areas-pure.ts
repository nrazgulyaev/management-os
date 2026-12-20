/**
 * Market signal — the 14 Bali areas covered by the Market Map public MCP
 * (docs/benchmarks/claude-plugins-2026-12/plugins-devsales.md) and a pure
 * mapping from free-text location ("Jl. Pantai Berawa, Canggu") to one area.
 */

export const BALI_AREAS = [
  "Canggu",
  "Berawa",
  "Pererenan",
  "Seminyak",
  "Kerobokan",
  "Umalas",
  "Ubud",
  "Uluwatu",
  "Ungasan",
  "Bukit",
  "Sanur",
  "Nusa Dua",
  "Seseh",
  "Cemagi",
] as const;

export type BaliArea = (typeof BALI_AREAS)[number];

/** Extra spellings -> canonical area. Deliberately conservative. */
const ALIASES: Record<string, BaliArea> = {
  "echo beach": "Canggu",
  "batu bolong": "Canggu",
  "batu belig": "Seminyak",
  "tibubeneng": "Berawa",
  "pecatu": "Uluwatu",
  "bingin": "Uluwatu",
  "padang padang": "Uluwatu",
  "nusa dua": "Nusa Dua",
  "benoa": "Nusa Dua",
  "petitenget": "Seminyak",
  "kuta": "Seminyak",
};

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const NEEDLES: Array<{ needle: string; area: BaliArea }> = [
  ...BALI_AREAS.map((a) => ({ needle: norm(a), area: a as BaliArea })),
  ...Object.entries(ALIASES).map(([k, a]) => ({ needle: norm(k), area: a })),
];

/**
 * Pick the area named in a location string. Whole-word match; when several
 * areas appear, the one mentioned EARLIEST in the text wins ("Berawa, Canggu"
 * -> Berawa: the more specific part is normally written first), ties by longer
 * needle. Returns null when nothing matches (never guesses).
 */
export function mapLocationToArea(...texts: Array<string | null | undefined>): BaliArea | null {
  for (const t of texts) {
    if (!t) continue;
    const hay = ` ${norm(t)} `;
    let best: { idx: number; len: number; area: BaliArea } | null = null;
    for (const { needle, area } of NEEDLES) {
      const idx = hay.indexOf(` ${needle} `);
      if (idx < 0) continue;
      if (!best || idx < best.idx || (idx === best.idx && needle.length > best.len)) {
        best = { idx, len: needle.length, area };
      }
    }
    if (best) return best.area;
  }
  return null;
}

export function isBaliArea(s: string): s is BaliArea {
  return (BALI_AREAS as readonly string[]).includes(s);
}

/**
 * Stage 4 — Development → Management villa handover: pure helpers
 * (validation of the owners split, slug building). No I/O.
 */

export interface HandoverOwner {
  displayName: string;
  type: "individual" | "company";
  email: string | null;
  /** 0–100 */
  sharePercent: number;
}

export interface HandoverVillaSnapshot {
  unitCode: string;
  name: string | null;
  projectName: string;
  location: string | null;
  bedrooms: number;
  bathrooms: string | null;
  builtAreaSqm: string | null;
  landAreaSqm: string | null;
  poolAreaSqm: string | null;
  viewType: string | null;
  coordinates: unknown;
}

export interface HandoverPayload {
  villa: HandoverVillaSnapshot;
  owners: HandoverOwner[];
}

/** Shares must be positive and add up to 100 (±0.01 rounding). */
export function validateOwnersSplit(owners: readonly HandoverOwner[]): string | null {
  if (owners.length === 0) return "Add at least one owner.";
  if (owners.length > 20) return "At most 20 owners.";
  for (const o of owners) {
    if (!o.displayName.trim()) return "Every owner needs a name.";
    if (!(o.sharePercent > 0 && o.sharePercent <= 100)) {
      return `Share for ${o.displayName} must be between 0 and 100%.`;
    }
  }
  const total = owners.reduce((s, o) => s + o.sharePercent, 0);
  if (Math.abs(total - 100) > 0.01) {
    return `Shares add up to ${Math.round(total * 100) / 100}% — they must total 100%.`;
  }
  const emails = owners.map((o) => o.email?.toLowerCase()).filter(Boolean);
  if (new Set(emails).size !== emails.length) return "Two owners have the same email.";
  return null;
}

export function slugify(input: string): string {
  const s = input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 48)
    .replace(/^-|-$/g, "");
  return s || "villa";
}

export function ownersSummary(owners: readonly HandoverOwner[]): string {
  return owners.map((o) => `${o.displayName} ${Math.round(o.sharePercent * 100) / 100}%`).join(" · ");
}

export function villaLabel(v: HandoverVillaSnapshot): string {
  return `${v.projectName} · ${v.unitCode}${v.name ? ` — ${v.name}` : ""}`;
}

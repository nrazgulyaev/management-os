/**
 * White-label branding — pure helpers (no I/O, no server-only; unit-testable).
 *
 * Applies to EXTERNAL surfaces only (investor / buyer / owner portals, guest
 * stay app, outgoing emails, PDFs). Internal Mgmt / Dev OS chrome is never
 * rebranded.
 */

export const HEX_RE = /^#[0-9a-fA-F]{6}$/;
/** WCAG AA for normal text. */
export const AA_NORMAL = 4.5;
const WHITE = "#ffffff";

export type Rgb = [number, number, number];

export function normalizeHex(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  let s = input.trim();
  if (/^[0-9a-fA-F]{6}$/.test(s)) s = `#${s}`;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return HEX_RE.test(s) ? s.toLowerCase() : null;
}

export function hexToRgb(hex: string): Rgb {
  const h = normalizeHex(hex);
  if (!h) throw new Error(`invalid hex colour: ${hex}`);
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance(hex: string): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export function mixHex(a: string, b: string, weightB: number): string {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex([
    A[0] + (B[0] - A[0]) * weightB,
    A[1] + (B[1] - A[1]) * weightB,
    A[2] + (B[2] - A[2]) * weightB,
  ]);
}

export interface AccentResolution {
  /** The accent to actually use (always AA against white). */
  hex: string;
  /** True when the requested colour was darkened to reach AA. */
  adjusted: boolean;
  /** Contrast of `hex` against white (text-on-accent AND accent-as-text on white). */
  ratio: number;
}

/**
 * Accent is used both as a button/badge background with white text and as
 * link/text colour on a white-ish canvas, so it must reach AA (4.5:1) against
 * white. Too-light colours are auto-darkened (mixed toward black) in small
 * steps; the result is deterministic. Returns null for an invalid colour.
 */
export function ensureAccessibleAccent(input: string | null | undefined): AccentResolution | null {
  const hex = normalizeHex(input);
  if (!hex) return null;
  if (contrastRatio(hex, WHITE) >= AA_NORMAL) {
    return { hex, adjusted: false, ratio: contrastRatio(hex, WHITE) };
  }
  let out = hex;
  for (let w = 0.04; w <= 1.0001; w += 0.04) {
    out = mixHex(hex, "#000000", w);
    if (contrastRatio(out, WHITE) >= AA_NORMAL) break;
  }
  return { hex: out, adjusted: true, ratio: contrastRatio(out, WHITE) };
}

/** CSS custom properties for a scope root. Empty when no (valid) accent. */
export function accentCssVars(accentHex: string | null | undefined): Record<string, string> {
  const r = ensureAccessibleAccent(accentHex);
  if (!r) return {};
  const weak = mixHex(r.hex, WHITE, 0.88);
  const deep = mixHex(r.hex, "#000000", 0.2);
  return {
    "--accent": r.hex,
    "--accent-contrast": WHITE,
    "--accent-weak": weak,
    "--accent-soft": weak,
    "--accent-deep": deep,
    "--color-accent": r.hex,
    "--color-accent-contrast": WHITE,
    "--color-accent-weak": weak,
    "--color-accent-soft": weak,
    "--color-accent-deep": deep,
    // Dev OS engineering palette (investor portal) uses amber as its accent.
    "--amber": r.hex,
    "--color-amber": r.hex,
    "--amber-deep": deep,
    "--color-amber-deep": deep,
    "--amber-soft": mixHex(r.hex, WHITE, 0.55),
    "--color-amber-soft": mixHex(r.hex, WHITE, 0.55),
  };
}

// ---------------------------------------------------------------- brand model

export interface OrgBrand {
  displayName: string;
  logoUrl: string | null;
  logoMime: string | null;
  accentHex: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
  legalName: string | null;
  showPoweredBy: boolean;
  /** True when the org has configured at least one branding field. */
  isCustom: boolean;
}

export const DEFAULT_BRAND_NAME = "Arconique";

export function defaultBrand(): OrgBrand {
  return {
    displayName: DEFAULT_BRAND_NAME,
    logoUrl: null,
    logoMime: null,
    accentHex: null,
    supportEmail: null,
    supportPhone: null,
    legalName: null,
    showPoweredBy: true,
    isCustom: false,
  };
}

export interface BrandRow {
  displayName: string | null;
  logoUrl: string | null;
  logoMime: string | null;
  accentHex: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
  legalName: string | null;
  showPoweredBy: boolean;
}

export function brandFromRow(row: BrandRow | null | undefined): OrgBrand {
  if (!row) return defaultBrand();
  const accent = ensureAccessibleAccent(row.accentHex);
  const name = row.displayName?.trim();
  return {
    displayName: name || DEFAULT_BRAND_NAME,
    logoUrl: row.logoUrl && /^https:\/\//i.test(row.logoUrl) ? row.logoUrl : null,
    logoMime: row.logoMime,
    accentHex: accent?.hex ?? null,
    supportEmail: row.supportEmail?.trim() || null,
    supportPhone: row.supportPhone?.trim() || null,
    legalName: row.legalName?.trim() || null,
    showPoweredBy: row.showPoweredBy,
    isCustom: true,
  };
}

// ------------------------------------------------------------------ validation

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const PHONE_RE = /^\+?[0-9][0-9 ()\-.]{5,24}$/;

export interface BrandingInput {
  displayName?: string | null;
  accentHex?: string | null;
  supportEmail?: string | null;
  supportPhone?: string | null;
  legalName?: string | null;
  showPoweredBy?: boolean;
}

export interface ValidatedBranding {
  displayName: string | null;
  accentHex: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
  legalName: string | null;
  showPoweredBy: boolean;
  /** Set when the accent was darkened to meet AA. */
  accentAdjustedFrom: string | null;
}

const blank = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim() : null);
// Strip control chars + angle brackets: these strings reach HTML emails and PDFs.
const cleanText = (v: string) => v.replace(/[\u0000-\u001f\u007f<>]/g, "").trim();

export function validateBranding(
  input: BrandingInput,
): { ok: true; value: ValidatedBranding } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const displayRaw = blank(input.displayName);
  const displayName = displayRaw ? cleanText(displayRaw) : null;
  if (displayName && (displayName.length < 2 || displayName.length > 60)) {
    errors.displayName = "Display name must be 2-60 characters.";
  }
  const legalRaw = blank(input.legalName);
  const legalName = legalRaw ? cleanText(legalRaw) : null;
  if (legalName && legalName.length > 120) errors.legalName = "Legal name must be at most 120 characters.";

  let accentHex: string | null = null;
  let accentAdjustedFrom: string | null = null;
  const accentRaw = blank(input.accentHex);
  if (accentRaw) {
    const r = ensureAccessibleAccent(accentRaw);
    if (!r) errors.accentHex = "Accent colour must be a hex value like #0e3b2e.";
    else {
      accentHex = r.hex;
      if (r.adjusted) accentAdjustedFrom = normalizeHex(accentRaw);
    }
  }
  const emailRaw = blank(input.supportEmail);
  if (emailRaw && (!EMAIL_RE.test(emailRaw) || emailRaw.length > 160)) {
    errors.supportEmail = "Enter a valid support email.";
  }
  const phoneRaw = blank(input.supportPhone);
  if (phoneRaw && !PHONE_RE.test(phoneRaw)) errors.supportPhone = "Enter a valid support phone (digits, +, spaces).";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      displayName,
      accentHex,
      supportEmail: emailRaw,
      supportPhone: phoneRaw,
      legalName,
      showPoweredBy: input.showPoweredBy ?? true,
      accentAdjustedFrom,
    },
  };
}

export const LOGO_MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;

export function validateLogoFile(file: { type: string; size: number }): string | null {
  if (!(LOGO_MIMES as readonly string[]).includes(file.type)) return "Logo must be PNG, JPEG or WebP.";
  if (file.size <= 0) return "Logo file is empty.";
  if (file.size > LOGO_MAX_BYTES) return "Logo must be 2 MB or smaller.";
  return null;
}

// -------------------------------------------------------------- email / footer

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain footer lines used by emails and PDFs. */
export function footerLines(brand: OrgBrand): string[] {
  const lines: string[] = [];
  lines.push(brand.legalName ?? brand.displayName);
  const contact = [brand.supportEmail, brand.supportPhone].filter(Boolean).join(" · ");
  if (contact) lines.push(`Support: ${contact}`);
  if (brand.showPoweredBy) lines.push("Powered by Arconique");
  return lines;
}

/** Wrap an outgoing email with the org's header (logo/name) and footer. */
export function brandEmailBodies(
  brand: OrgBrand,
  bodyHtml: string,
  bodyText: string,
): { html: string; text: string } {
  const accent = brand.accentHex ?? "#0e3b2e";
  const header = brand.logoUrl
    ? `<div style="padding:0 0 16px"><img src="${esc(brand.logoUrl)}" alt="${esc(brand.displayName)}" style="max-height:48px;max-width:220px;height:auto" /></div>`
    : `<div style="padding:0 0 16px;font:600 18px Arial,sans-serif;color:${accent}">${esc(brand.displayName)}</div>`;
  const lines = footerLines(brand);
  const footer = `<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e5e0d8;font:12px/1.5 Arial,sans-serif;color:#6b655d">${lines.map(esc).join("<br/>")}</div>`;
  return {
    html: `${header}${bodyHtml}${footer}`,
    text: `${bodyText}\n\n--\n${lines.join("\n")}`,
  };
}

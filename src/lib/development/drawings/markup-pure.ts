/**
 * Drawing markup — pure geometry/normalization helpers (no DB, client-safe).
 * All stored coordinates are normalized to the sheet: x,y in [0,1], origin
 * top-left, so pins survive zoom, resize and different image resolutions.
 */

export const PIN_KINDS = ["comment", "issue", "rfi", "punch"] as const;
export const SHAPE_KINDS = ["rect", "cloud", "arrow", "text"] as const;
export const MARKUP_KINDS = [...PIN_KINDS, ...SHAPE_KINDS] as const;
export type MarkupKind = (typeof MARKUP_KINDS)[number];
export const LINK_TYPES = ["rfi", "punch_item"] as const;
export type LinkType = (typeof LINK_TYPES)[number];

export interface Pt { x: number; y: number }
export type Geometry =
  | { type: "point"; x: number; y: number }
  | { type: "rect"; x: number; y: number; w: number; h: number }
  | { type: "arrow"; x1: number; y1: number; x2: number; y2: number }
  | { type: "text"; x: number; y: number };

export interface View { scale: number; tx: number; ty: number }
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 16;

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const clamp01 = (n: number) => clamp(n, 0, 1);
const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export const isPinKind = (k: string): boolean => (PIN_KINDS as readonly string[]).includes(k);
export const isMarkupKind = (k: string): k is MarkupKind => (MARKUP_KINDS as readonly string[]).includes(k);

/** Content-space size (px of the rendered, unzoomed sheet) → normalized point. Pointer is relative to the viewport box. */
export function screenToNorm(px: number, py: number, view: View, size: { w: number; h: number }): Pt {
  return {
    x: (px - view.tx) / (view.scale * size.w),
    y: (py - view.ty) / (view.scale * size.h),
  };
}
export function normToScreen(p: Pt, view: View, size: { w: number; h: number }): Pt {
  return { x: p.x * size.w * view.scale + view.tx, y: p.y * size.h * view.scale + view.ty };
}

/** Zoom by `factor` keeping the point under the cursor (viewport px) fixed. */
export function zoomAt(view: View, factor: number, cx: number, cy: number): View {
  const scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  const k = scale / view.scale;
  return { scale, tx: cx - (cx - view.tx) * k, ty: cy - (cy - view.ty) * k };
}

/** Validate + clamp geometry for `kind`; returns null when invalid. Pins force a point geometry. */
export function normalizeGeometry(kind: string, g: unknown): Geometry | null {
  if (!isMarkupKind(kind) || typeof g !== "object" || g === null) return null;
  const o = g as Record<string, unknown>;
  if (isPinKind(kind) || kind === "text") {
    if (!isNum(o.x) || !isNum(o.y)) return null;
    return { type: kind === "text" ? "text" : "point", x: clamp01(o.x), y: clamp01(o.y) };
  }
  if (kind === "arrow") {
    if (![o.x1, o.y1, o.x2, o.y2].every(isNum)) return null;
    const a = { x1: clamp01(o.x1 as number), y1: clamp01(o.y1 as number), x2: clamp01(o.x2 as number), y2: clamp01(o.y2 as number) };
    if (Math.hypot(a.x2 - a.x1, a.y2 - a.y1) < 0.002) return null;
    return { type: "arrow", ...a };
  }
  // rect | cloud: accept any two corners, store as x,y,w,h
  if (![o.x, o.y, o.w, o.h].every(isNum)) return null;
  const x0 = clamp01(Math.min(o.x as number, (o.x as number) + (o.w as number)));
  const x1 = clamp01(Math.max(o.x as number, (o.x as number) + (o.w as number)));
  const y0 = clamp01(Math.min(o.y as number, (o.y as number) + (o.h as number)));
  const y1 = clamp01(Math.max(o.y as number, (o.y as number) + (o.h as number)));
  if (x1 - x0 < 0.002 || y1 - y0 < 0.002) return null;
  return { type: "rect", x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Anchor point (for list sorting / "jump to"): pin point, rect centre, arrow tail. */
export function anchorOf(g: Geometry): Pt {
  switch (g.type) {
    case "point":
    case "text": return { x: g.x, y: g.y };
    case "rect": return { x: g.x + g.w / 2, y: g.y + g.h / 2 };
    case "arrow": return { x: g.x1, y: g.y1 };
  }
}

/** Deterministic per-author colour from a fixed palette. */
export const AUTHOR_PALETTE = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#be185d", "#4d7c0f"];
export function colorForUser(userId: string | null | undefined): string {
  if (!userId) return AUTHOR_PALETTE[0];
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return AUTHOR_PALETTE[h % AUTHOR_PALETTE.length];
}

export interface FilterableMarkup { kind: string; status: string; createdBy: string | null; page?: number }
export interface MarkupFilter { status?: "open" | "resolved" | "all"; author?: string | "all"; kind?: string | "all"; hiddenAuthors?: ReadonlySet<string>; hiddenKinds?: ReadonlySet<string> }

export function filterMarkups<T extends FilterableMarkup>(items: T[], f: MarkupFilter): T[] {
  return items.filter((m) => {
    if (f.status && f.status !== "all" && m.status !== f.status) return false;
    if (f.author && f.author !== "all" && m.createdBy !== f.author) return false;
    if (f.kind && f.kind !== "all" && m.kind !== f.kind) return false;
    if (f.hiddenAuthors && m.createdBy && f.hiddenAuthors.has(m.createdBy)) return false;
    if (f.hiddenKinds && f.hiddenKinds.has(m.kind)) return false;
    return true;
  });
}

/**
 * Carry-forward: markups of OTHER revisions of the same drawing that are still
 * open show as read-only ghosts on the revision being viewed.
 */
export function ghostMarkups<T extends { revisionId: string; status: string }>(all: T[], currentRevisionId: string): T[] {
  return all.filter((m) => m.revisionId !== currentRevisionId && m.status === "open");
}

/** Text prefilled into the RFI question when raising one from a markup. */
export function buildRfiQuestion(input: { drawingCode: string; drawingTitle: string; revisionLabel: string; page: number; body: string | null; at: Pt }): string {
  const loc = `${input.drawingCode} Rev ${input.revisionLabel}, sheet ${input.page}, at ${(input.at.x * 100).toFixed(0)}% / ${(input.at.y * 100).toFixed(0)}%`;
  const b = (input.body ?? "").trim();
  return `[${loc} — ${input.drawingTitle}] ${b || "Clarification needed at this location."}`;
}

export function projectCodeFromSlug(slug: string): string {
  const c = slug.replace(/[^a-z0-9]+/gi, "").toUpperCase().slice(0, 6);
  return c || "PRJ";
}

/** SVG path (pixel space) for a revision-cloud around a rectangle: scalloped arcs of ~`bump` px. */
export function cloudPath(x: number, y: number, w: number, h: number, bump = 14): string {
  const edge = (x0: number, y0: number, x1: number, y1: number): string => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.round(len / bump));
    let d = "";
    for (let i = 1; i <= n; i++) {
      const ex = x0 + ((x1 - x0) * i) / n;
      const ey = y0 + ((y1 - y0) * i) / n;
      d += ` A ${len / n / 2} ${len / n / 2} 0 0 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
    }
    return d;
  };
  return `M ${x} ${y}${edge(x, y, x + w, y)}${edge(x + w, y, x + w, y + h)}${edge(x + w, y + h, x, y + h)}${edge(x, y + h, x, y)} Z`;
}

// ── PDF sheets ───────────────────────────────────────────────────────────────

/** Keep only markups drawn on the given PDF page (image sheets are always page 1). */
export function markupsOnPage<T extends { page: number }>(items: T[], page: number): T[] {
  return items.filter((m) => m.page === page);
}

/** Clamp a requested page into [1, numPages]; non-finite input falls back to 1. */
export function clampPage(page: number, numPages: number): number {
  const n = Math.max(1, Math.floor(Number.isFinite(numPages) ? numPages : 1));
  if (!Number.isFinite(page)) return 1;
  return clamp(Math.floor(page), 1, n);
}

export interface PdfRenderPlan {
  /** pdf.js viewport scale (canvas px per PDF point). */
  scale: number;
  canvasW: number;
  canvasH: number;
  /** True when the cap reduced the sharpness the zoom level would have wanted. */
  capped: boolean;
}

/**
 * How big to rasterise a PDF page. The page is displayed at `cssWidth` CSS px
 * before zoom and then magnified by `viewScale`, so the sharp resolution is
 * cssWidth * viewScale * dpr canvas px wide. That is capped on the longest side
 * and on total pixels so deep zoom on a large sheet cannot exhaust memory
 * (iOS Safari silently fails canvases above ~16.7M px).
 */
export function planPdfRender(input: {
  pageWidthPt: number;
  pageHeightPt: number;
  cssWidth: number;
  viewScale: number;
  dpr: number;
  maxSide?: number;
  maxPixels?: number;
}): PdfRenderPlan {
  const maxSide = input.maxSide ?? 8192;
  const maxPixels = input.maxPixels ?? 16_000_000;
  const w = Math.max(1, input.pageWidthPt);
  const h = Math.max(1, input.pageHeightPt);
  // Never render below the unzoomed fit, never above 4x device pixels.
  const want = Math.max(1, Math.min(input.viewScale, 8)) * Math.max(1, Math.min(input.dpr, 3));
  let px = Math.max(1, input.cssWidth) * want;
  let capped = false;
  // Convert caps to a max canvas width.
  const maxWidthBySide = Math.max(w, h) === w ? maxSide : (maxSide * w) / h;
  const maxWidthByPixels = Math.sqrt((maxPixels * w) / h);
  const maxW = Math.min(maxWidthBySide, maxWidthByPixels);
  if (px > maxW) {
    px = maxW;
    capped = true;
  }
  const scale = px / w;
  return { scale, canvasW: Math.max(1, Math.round(w * scale)), canvasH: Math.max(1, Math.round(h * scale)), capped };
}

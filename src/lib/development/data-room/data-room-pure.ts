/**
 * Data room — pure rules: link tokens (random, hashed at rest), grant status,
 * NDA acknowledgement validation, per-viewer filenames, view-log analytics.
 * No I/O, no "server-only": unit-testable.
 */
import { createHash, randomBytes } from "node:crypto";

export const DEFAULT_NDA_TEXT =
  "I will keep the contents of this data room confidential and use them only to evaluate this investment.";
export const SIGNED_URL_TTL_SECONDS = 60;

/** 256-bit URL-safe random token. Shown once to the GP; only its hash is stored. */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}
export function hashToken(token: string): string {
  return createHash("sha256").update(`data-room-token:${token}`).digest("hex");
}
export function isWellFormedToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}
export function hashNdaText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export interface GrantFacts {
  revokedAt: Date | null;
  expiresAt: Date | null;
  roomStatus: string;
}
export type GrantStatus = "active" | "revoked" | "expired" | "room_archived";

export function grantStatus(g: GrantFacts, now: Date): GrantStatus {
  if (g.revokedAt) return "revoked";
  if (g.roomStatus !== "active") return "room_archived";
  if (g.expiresAt && now.getTime() >= g.expiresAt.getTime()) return "expired";
  return "active";
}

export type NdaCheck = { ok: true; name: string } | { ok: false; error: string };
/** Typed-name acknowledgement; honest wording — this is not a certified e-signature. */
export function validateNdaAck(typedName: string, consent: boolean): NdaCheck {
  const name = typedName.replace(/\s+/g, " ").trim();
  if (!consent) return { ok: false, error: "You must tick the box to accept the confidentiality terms." };
  if (name.length < 3 || name.length > 120) return { ok: false, error: "Type your full name (3-120 characters)." };
  if (!/\p{L}/u.test(name)) return { ok: false, error: "Type your full name." };
  return { ok: true, name };
}

export function needsNda(room: { ndaRequired: boolean }, grant: { ndaAcceptedAt: Date | null }): boolean {
  return room.ndaRequired && !grant.ndaAcceptedAt;
}

/** Download filename carrying the viewer, so a leaked copy is traceable. */
export function watermarkedFileName(fileName: string, viewerLabel: string, on: boolean): string {
  if (!on) return fileName;
  const safe = viewerLabel.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "viewer";
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? `${fileName.slice(0, dot)}__${safe}${fileName.slice(dot)}` : `${fileName}__${safe}`;
}

export interface ViewRow {
  grantId: string;
  documentId: string | null;
  action: string;
  createdAt: Date;
}
export interface GrantRow {
  id: string;
  status: GrantStatus;
}
export interface DocStat { documentId: string; opens: number; downloads: number; viewers: number; lastAt: Date | null }
export interface ViewerStat { grantId: string; opens: number; downloads: number; lastAt: Date | null }

export function summarizeViews(views: ViewRow[], grants: GrantRow[]) {
  const docs = new Map<string, DocStat & { set: Set<string> }>();
  const viewers = new Map<string, ViewerStat>();
  for (const g of grants) viewers.set(g.id, { grantId: g.id, opens: 0, downloads: 0, lastAt: null });
  for (const v of views) {
    const vs = viewers.get(v.grantId);
    if (vs) {
      if (v.action === "open") vs.opens++;
      if (v.action === "download") vs.downloads++;
      if (!vs.lastAt || v.createdAt > vs.lastAt) vs.lastAt = v.createdAt;
    }
    if (v.documentId && (v.action === "open" || v.action === "download")) {
      const d = docs.get(v.documentId) ?? { documentId: v.documentId, opens: 0, downloads: 0, viewers: 0, lastAt: null, set: new Set<string>() };
      if (v.action === "open") d.opens++; else d.downloads++;
      d.set.add(v.grantId);
      d.viewers = d.set.size;
      if (!d.lastAt || v.createdAt > d.lastAt) d.lastAt = v.createdAt;
      docs.set(v.documentId, d);
    }
  }
  // "Not opened yet": live grants that never opened/downloaded a document.
  const notOpenedYet = grants
    .filter((g) => g.status === "active")
    .filter((g) => {
      const s = viewers.get(g.id)!;
      return s.opens + s.downloads === 0;
    })
    .map((g) => g.id);
  return {
    docs: [...docs.values()].map(({ set: _s, ...d }) => d),
    viewers: [...viewers.values()],
    notOpenedYet,
  };
}

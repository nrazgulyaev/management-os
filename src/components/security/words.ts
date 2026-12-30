import type { Tone } from "@/components/dashboard/work-page";

/** Words for the security pages. */
export interface SecurityEventRow {
  eventType: string;
  severity: string;
  metadata: unknown;
}

const WHAT: Record<string, { label: string; kind: "sign" | "step" | "system"; note?: string }> = {
  login_succeeded: { label: "Signed in", kind: "sign" },
  login_failed: { label: "Could not sign in", kind: "sign", note: "Wrong password" },
  login_locked: { label: "Sign-in is closed for a while", kind: "sign", note: "Too many wrong passwords in a row" },
  password_changed: { label: "Changed the password", kind: "sign" },
  sessions_revoked_others: { label: "Signed out on all other devices", kind: "sign" },
  mfa_enrolled: { label: "Started to set up the second step", kind: "step" },
  mfa_verified: { label: "Entered the code from the phone", kind: "step" },
  mfa_failed: { label: "Wrong code from the phone", kind: "step" },
  mfa_recovery_used: { label: "Used a backup code", kind: "step", note: "Ask if the phone is lost" },
  mfa_disabled: { label: "Switched the second step off", kind: "step", note: "Now the password alone is enough" },
  mfa_revoked: { label: "The second step was reset", kind: "step", note: "An admin did it" },
  cron_denied: { label: "A background job was refused", kind: "system", note: "It came with a wrong key" },
  suspicious_request: { label: "Strange request", kind: "system" },
  secret_missing: { label: "The key that protects data is not set", kind: "system", note: "Tell the platform team today" },
};

export function sayEvent(e: SecurityEventRow): { label: string; note?: string; tone: Tone } {
  const say = WHAT[e.eventType] ?? { label: e.eventType.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()), kind: "system" as const };
  const meta = (e.metadata ?? {}) as Record<string, unknown>;
  const note = e.eventType === "login_failed" && meta.reason !== "invalid_credentials" ? "Sign-in was closed at that moment" : say.note;
  return { label: say.label, note, tone: e.severity === "critical" ? "danger" : e.severity === "warning" ? "warn" : e.eventType === "login_failed" ? "warn" : "ok" };
}
export const kindOf = (eventType: string) => WHAT[eventType]?.kind ?? "system";
/** Locks of background jobs are the machine's own business. */
export const isNoise = (eventType: string) => eventType.startsWith("job_lock");
export const isImportant = (e: SecurityEventRow) => e.severity !== "info";

/** Who it was about: a member of the team, or the address somebody typed. */
export function whoIn(e: { appUserId: string | null; metadata: unknown }, names: Map<string, string>): string {
  const email = (e.metadata as { email?: unknown } | null)?.email;
  return (e.appUserId && names.get(e.appUserId)) || (typeof email === "string" && email) || "Not known";
}

export const CAMERA_STATE: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Works", tone: "ok" },
  offline: { label: "No picture", tone: "danger" },
  maintenance: { label: "Being repaired", tone: "warn" },
  archived: { label: "Removed", tone: "quiet" },
};
export const CAMERA_MAKERS: Record<string, string> = {
  ezviz: "EZVIZ",
  tplink: "TP-Link Tapo",
  reolink: "Reolink",
  hikvision: "Hikvision",
  ubiquiti: "Ubiquiti UniFi Protect",
  other: "Other",
};
export const makerName = (key: string | null) => (key ? (CAMERA_MAKERS[key.toLowerCase()] ?? key) : null);

import type { Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";

/** Checks made before a release, by their key. */
const GATE: Record<string, string> = {
  no_demo_mode: "The demo mode is off",
  no_dev_cron_bypass: "Background jobs are protected",
  security_secrets: "Secret keys are set",
  notifications_mode: "Messages go to real people",
  bootstrap_secret: "The first-start key is safe",
  ai_mode: "AI is set up",
  no_demo_security_fallbacks: "No demo keys are used",
};
export const gateName = (key: string) => GATE[key] ?? String(humanize(key));

export const MODE: Record<string, string> = { development: "A developer's copy", staging: "The test site", production: "The live site", test: "Automatic tests" };

export const SETTING: Record<string, { label: string; tone: Tone }> = {
  ok: { label: "Set", tone: "ok" },
  not_required: { label: "Not needed here", tone: "quiet" },
  warning: { label: "Worth a look", tone: "warn" },
  missing: { label: "Missing", tone: "warn" },
  fatal: { label: "Must be fixed", tone: "danger" },
};

export const AREA: Record<string, string> = { core: "Main settings", supabase: "Database and sign-in", security: "Protection", notifications: "Messages", ai: "AI", payments: "Payments", demo: "Demo", unknown: "Other" };

/** Folders in the file storage, by their name there. */
const FOLDER: Record<string, [string, string]> = {
  "task-attachments": ["Photos from tasks", "Cleaning, repairs, damage"],
  "guest-request-attachments": ["Photos from guests", "Requests and chats"],
  "arconique-documents": ["Documents", "Agreements, drawings, guest passports"],
  "dev-os-site-photos": ["Construction photos", "Development OS"],
  "dev-os-voice-notes": ["Voice notes", "Development OS"],
  "owner-bundles": ["Files for owners", "Statements packed together"],
  "agent-knowledge-docs": ["Files for AI assistants", "What the assistants read"],
  "villa-photos": ["Photos of the villas", "Seen by guests and owners"],
  "org-branding": ["Company logo", "Cabinets, letters, PDF"],
};
export const folder = (name: string, usedBy: string): [string, string] => FOLDER[name] ?? [String(humanize(name)), usedBy];

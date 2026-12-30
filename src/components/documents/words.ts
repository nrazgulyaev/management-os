import type { Tone } from "@/components/dashboard/work-page";
import type { DocAppRow } from "@/features/documents/app-services";

export const KIND: Record<string, string> = {
  contract: "Agreement",
  certificate: "Permit or licence",
  policy: "Insurance",
  statement: "Statement",
  invoice: "Bill",
  receipt: "Receipt",
  kyc: "Passport or ID",
  guide: "Instruction",
  photo: "Photo or plan",
  other: "Other",
};
export const kind = (k: string) => KIND[k] ?? "Other";

export const PLACE: Record<string, string> = { villa: "Villa", owner: "Owner", project: "Project", booking: "Booking", supplier: "Supplier", task: "Task", maintenance: "Repair" };

export const SEEN_BY: Record<string, string> = { internal: "Only the team", owner: "The owner too", guest: "The guest too", public: "Everyone" };

export const SIGNER: Record<string, string> = { owner: "Owner", guest: "Guest", supplier: "Supplier", counterparty: "The other side", internal: "Our team" };

export const SIGN_STATE: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Waits for a signature", tone: "warn" },
  sent: { label: "Waits for a signature", tone: "warn" },
  viewed: { label: "Opened, not signed", tone: "warn" },
  signed: { label: "Signed", tone: "ok" },
  countersigned: { label: "Signed by both", tone: "ok" },
  declined: { label: "Refused", tone: "danger" },
  cancelled: { label: "Taken back", tone: "quiet" },
};

export const waitsForSign = (d: DocAppRow) => !d.signedAt && ["pending", "sent", "viewed"].includes(d.signatureStatus ?? "");

export function docState(d: DocAppRow): { label: string; tone: Tone } {
  if (d.status === "archived") return { label: "Put away", tone: "quiet" };
  if (d.expired) return { label: "Ran out", tone: "danger" };
  if (d.expiringSoon) return { label: "Runs out soon", tone: "warn" };
  if (d.signedAt) return { label: "Signed", tone: "ok" };
  return SIGN_STATE[d.signatureStatus ?? ""] ?? { label: "In use", tone: "ok" };
}

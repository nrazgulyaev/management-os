/** Pure constants for the AI draft review queue (no server-only: used by UI + tests). */
export const AI_DRAFT_KINDS = ["maintenance_ticket", "lead_followup", "thread_reply"] as const;
export type AiDraftKind = (typeof AI_DRAFT_KINDS)[number];

export const AI_DRAFT_KIND_LABEL: Record<AiDraftKind, string> = {
  maintenance_ticket: "Maintenance ticket",
  lead_followup: "Lead follow-up task",
  thread_reply: "Inbox reply (text only)",
};

/** Permission a person needs to approve/reject a draft of each kind. */
export const AI_DRAFT_APPROVE_PERMISSION: Record<AiDraftKind, string> = {
  maintenance_ticket: "maintenance.write",
  lead_followup: "crm_tasks.write",
  thread_reply: "crm_tasks.write",
};

export const AI_DRAFT_PRODUCT: Record<AiDraftKind, "mgmt" | "dev" | "both"> = {
  maintenance_ticket: "mgmt",
  lead_followup: "dev",
  thread_reply: "both",
};

export const MAINTENANCE_CATEGORIES = [
  "electrical", "plumbing", "ac", "pool", "internet", "furniture", "appliance", "structural", "landscaping", "pest", "other",
] as const;

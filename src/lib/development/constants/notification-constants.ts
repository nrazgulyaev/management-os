import type {
  NotificationChannel,
  NotificationRecipientType,
  NotificationTriggerEvent,
} from "@/lib/development/types/notifications";

export const TRIGGER_EVENTS: NotificationTriggerEvent[] = [
  "milestone_pre_invoice_due",
  "milestone_invoice_due",
  "milestone_overdue",
  "milestone_overdue_critical",
  "reservation_expiring",
  "contract_pending_signature",
  "late_fee_accrued",
  "discount_pending_approval",
  "system_event",
];

export const TRIGGER_EVENT_LABEL: Record<NotificationTriggerEvent, string> = {
  milestone_pre_invoice_due: "Milestone pre-invoice due",
  milestone_invoice_due: "Milestone invoice due",
  milestone_overdue: "Milestone overdue",
  milestone_overdue_critical: "Milestone critically overdue",
  reservation_expiring: "Reservation expiring soon",
  contract_pending_signature: "Contract pending signature",
  late_fee_accrued: "Late fee accrued",
  discount_pending_approval: "Discount pending approval",
  system_event: "System event",
};

export const CHANNELS: NotificationChannel[] = [
  "email",
  "whatsapp",
  "sms",
  "in_app",
];

export const CHANNEL_LABEL: Record<NotificationChannel, string> = {
  email: "Email",
  whatsapp: "WhatsApp",
  sms: "SMS",
  in_app: "In-app",
};

/** Channels the dispatch job can deliver on (WhatsApp via the org's own connection). */
export const ACTIVE_CHANNELS: ReadonlyArray<NotificationChannel> = [
  "email",
  "whatsapp",
  "in_app",
];

/**
 * Trigger events the scheduled dispatch job (dev-os-notification-dispatch)
 * actually evaluates. A rule on any other trigger never fires — the rules
 * tab labels it "Not evaluated" instead of looking live (PROD-7).
 */
export const EVALUATED_TRIGGER_EVENTS: ReadonlyArray<string> = [
  "milestone_pre_invoice_due",
  "milestone_invoice_due",
  "milestone_overdue",
  "milestone_overdue_critical",
  "reservation_expiring",
];

export const RECIPIENT_TYPES: NotificationRecipientType[] = [
  "buyer",
  "sales_manager",
  "project_manager",
  "admin",
  "specific_role",
  "specific_user",
];

export const RECIPIENT_TYPE_LABEL: Record<NotificationRecipientType, string> = {
  buyer: "Buyer (contact)",
  sales_manager: "Sales manager (project-scoped)",
  project_manager: "Project manager",
  admin: "Workspace admin",
  specific_role: "Specific role",
  specific_user: "Specific user",
};

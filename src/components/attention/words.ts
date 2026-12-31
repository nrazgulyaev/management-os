import type { Tone } from "@/components/dashboard/work-page";
import type { AttentionKind, Severity } from "@/features/attention/attention-pure";

export const MATTER: Record<AttentionKind, string> = {
  statement_disputed: "Owner does not agree",
  statement_stuck: "Statement is waiting",
  payout_stuck: "Payout is waiting",
  booking_unpaid: "Booking not paid",
  maintenance_open: "Repair",
  damage_open: "Damage",
  task_overdue: "Late task",
  owner_message: "Letter from an owner",
  guest_message: "Letter from a guest",
  review_unanswered: "Review without an answer",
  job_failed: "Background job",
  commitment_due: "Promise to a guest",
  turnover_at_risk: "Villa may not be ready",
  channel_alert: "Platform",
  payment_needs_person: "Payment",
  booking_request: "Booking request",
};

export const URGENCY: Record<Severity, { label: string; tone: Tone }> = {
  critical: { label: "Now", tone: "danger" },
  high: { label: "Today", tone: "danger" },
  medium: { label: "Soon", tone: "warn" },
  low: { label: "When there is time", tone: "quiet" },
};

export const age = (days: number) => (days < 1 ? "since today" : days === 1 ? "for a day" : `for ${days} days`);

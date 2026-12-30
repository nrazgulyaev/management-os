import type { Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";

/** Messages the system writes by itself, by what they are about. */
export const ABOUT: Record<string, string> = {
  low_stock_alert: "Something is running out in stock",
  internal_daily_digest: "The day in one letter",
  cleaning_assigned: "A cleaning for you",
  cleaning_problem: "A problem found while cleaning",
  turnover_sla_alert: "A villa may not be ready in time",
  automation_notice: "A step for a guest needs you",
  compliance_expiry: "A document runs out soon",
  billing_dunning: "The subscription is not paid",
  "calendar.conflict": "Two guests on the same nights",
  "direct_booking.request_submitted": "A new booking request",
  "direct_booking.booking_confirmed": "A booking is confirmed",
  "direct_booking.deposit_created": "A prepayment to pay",
  "direct_booking.deposit_marked_paid": "A prepayment is paid",
  "direct_booking.deposit_failed": "A prepayment did not go through",
  "direct_booking.deposit_expired": "A prepayment ran out of time",
  "direct_booking.deposit_guest_claimed_paid": "The guest says they have paid",
  "direct_booking.hold_expiring": "Days are held only a little longer",
  "direct_booking.hold_expired": "Held days are free again",
  "direct_booking.reconciliation_failed": "A payment does not match",
  "direct_booking.payment_needs_person": "A payment needs a look",
  "guest_ai.handoff_created": "A guest asks for a person",
  "guest_ai.safety_attention": "A guest may need help",
  "guest_service_order.created": "A guest ordered a service",
  "guest_stay.service_request_created": "A guest asks for something",
  "guest_stay.verification_code": "Entry code for a guest",
  "owner.statement.issued": "A new statement for the owner",
  "owner.payout.scheduled": "A payout for the owner",
  "owner.stay.approved": "The owner's stay is agreed",
  "owner.maintenance.completed": "Repairs are finished in the owner's villa",
  "owner.calendar.updated": "News in the owner's calendar",
  "owner_balance.withdrawal_requested": "An owner asks for their money",
  "owner_agreement.confirmed": "An owner signed the agreement",
  "service_fulfilment.vendor_invoice_received": "A bill from a supplier",
};
export const about = (key: string) => ABOUT[key] ?? String(humanize(key.replace(/^.*\./, "")));

export const CHANNEL: Record<string, string> = { in_app: "Here in the system", email: "Email", whatsapp: "WhatsApp", sms: "SMS", telegram: "Telegram" };
export const TO: Record<string, string> = { internal_user: "To the team", owner: "To an owner", guest: "To a guest", role: "To a role" };

export const MESSAGE_STATE: Record<string, { label: string; tone: Tone }> = {
  queued: { label: "Waits", tone: "warn" },
  sent: { label: "Sent", tone: "ok" },
  failed: { label: "Not sent", tone: "danger" },
  suppressed: { label: "Turned off", tone: "quiet" },
  cancelled: { label: "Taken back", tone: "quiet" },
};

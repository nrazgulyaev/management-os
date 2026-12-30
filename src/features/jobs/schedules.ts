/**
 * PLAT-1 — the production schedule for every cron route.
 *
 * Single source of truth: `vercel.json` → `schedules` is GENERATED from this
 * file (`npm run schedules:sync`) and a unit test fails if they drift.
 *
 * Vercel Schedules, path targets (the routes already verify
 * `Authorization: Bearer $CRON_SECRET`; Vercel sends it on scheduled
 * requests). Each route runs through `handleCronJobRequest` → `executeJob`,
 * which takes the per-job lock and writes `job_runs`, so a duplicate or
 * overlapping delivery is skipped, and every run is visible on
 * /dashboard/jobs.
 *
 * All times are Bali time (Asia/Makassar, UTC+8, no DST).
 *
 * Founder decision 2026-12-05: schedule everything, including the money
 * jobs (milestone invoices, late fees, pricing, drawdown/installment
 * overdue, reservation/deposit expiry), client messaging, AI agents and
 * subscription/trial lifecycle.
 *
 * Not scheduled (see SCHEDULE_EXCLUDED): the run-all fan-out (it would
 * double-run jobs that have their own schedule) and the public health probe.
 */

export const SCHEDULE_TIMEZONE = "Asia/Makassar";

export type ScheduleEntry = {
  /** Route under /api/cron. */
  path: `/api/cron/${string}`;
  /** Five-field cron, Bali time. */
  cron: string;
};

export const SCHEDULES: Record<string, ScheduleEntry> = {
  // ── Frequent operational sweeps ─────────────────────────────────────────
  "direct-booking-expiry": { path: "/api/cron/direct-booking-expiry", cron: "*/5 * * * *" },
  "channel-delivery": { path: "/api/cron/channel-delivery", cron: "* * * * *" },
  "price-autopilot": { path: "/api/cron/price-autopilot", cron: "* * * * *" },
  "price-review": { path: "/api/cron/price-review", cron: "4-59/10 * * * *" },
  "channel-reservations-pull": { path: "/api/cron/channel-reservations-pull", cron: "*/5 * * * *" },
  "channel-inventory-sync": { path: "/api/cron/channel-inventory-sync", cron: "*/15 * * * *" },
  "channel-rates-sync": { path: "/api/cron/channel-rates-sync", cron: "*/30 * * * *" },
  "direct-booking-deposit-expiry": { path: "/api/cron/direct-booking-deposit-expiry", cron: "*/5 * * * *" },
  "dev-os-push-notification-dispatch": { path: "/api/cron/dev-os-push-notification-dispatch", cron: "*/5 * * * *" },
  "dev-os-whatsapp-inbound-processor": { path: "/api/cron/dev-os-whatsapp-inbound-processor", cron: "*/5 * * * *" },
  "dev-os-sales-digest": { path: "/api/cron/dev-os-sales-digest", cron: "0 8 * * *" },
  "dev-os-lead-nurture": { path: "/api/cron/dev-os-lead-nurture", cron: "*/10 * * * *" },
  "dev-os-bulk-import-processor": { path: "/api/cron/dev-os-bulk-import-processor", cron: "*/5 * * * *" },
  "dev-os-data-export-processor": { path: "/api/cron/dev-os-data-export-processor", cron: "*/5 * * * *" },
  "dev-os-webhook-delivery": { path: "/api/cron/dev-os-webhook-delivery", cron: "*/5 * * * *" },
  "notifications-deliver": { path: "/api/cron/notifications-deliver", cron: "*/10 * * * *" },
  "dev-os-notification-dispatch": { path: "/api/cron/dev-os-notification-dispatch", cron: "*/10 * * * *" },
  "turnover-sla": { path: "/api/cron/turnover-sla", cron: "*/15 * * * *" },
  "guest-journey": { path: "/api/cron/guest-journey", cron: "*/15 * * * *" },
  "dev-os-photo-analyst": { path: "/api/cron/dev-os-photo-analyst", cron: "*/15 * * * *" },
  "calendar-sync": { path: "/api/cron/calendar-sync", cron: "*/5 * * * *" },
  "maintenance-sla-scan": { path: "/api/cron/maintenance-sla-scan", cron: "*/30 * * * *" },
  "dev-os-construction-supervisor": { path: "/api/cron/dev-os-construction-supervisor", cron: "*/30 * * * *" },
  "dev-os-document-extraction": { path: "/api/cron/dev-os-document-extraction", cron: "*/30 * * * *" },
  "payment-status-sync": { path: "/api/cron/payment-status-sync", cron: "*/30 * * * *" },
  "reconciliation-engine": { path: "/api/cron/reconciliation-engine", cron: "15,45 * * * *" },
  "messaging-auto-response-evaluator": { path: "/api/cron/messaging-auto-response-evaluator", cron: "*/5 * * * *" },
  "messaging-status-sync": { path: "/api/cron/messaging-status-sync", cron: "*/15 * * * *" },
  "messaging-inbound-poll": { path: "/api/cron/messaging-inbound-poll", cron: "*/15 * * * *" },

  // ── Hourly ───────────────────────────────────────────────────────────────
  "bank-account-sync": { path: "/api/cron/bank-account-sync", cron: "5 * * * *" },
  "dev-os-content-publish-scheduler": { path: "/api/cron/dev-os-content-publish-scheduler", cron: "10 * * * *" },
  "attribution-engine": { path: "/api/cron/attribution-engine", cron: "20 * * * *" },
  "google-workspace-health-check": { path: "/api/cron/google-workspace-health-check", cron: "25 * * * *" },
  "channel-conflict-detector": { path: "/api/cron/channel-conflict-detector", cron: "*/10 * * * *" },
  "stripe-event-poller": { path: "/api/cron/stripe-event-poller", cron: "35 * * * *" },
  "concierge-commitments": { path: "/api/cron/concierge-commitments", cron: "45 * * * *" },
  "material-usage-bridge": { path: "/api/cron/material-usage-bridge", cron: "40 */3 * * *" },
  "marketing-metrics-sync": { path: "/api/cron/marketing-metrics-sync", cron: "50 */3 * * *" },
  "marketing-campaigns-sync": { path: "/api/cron/marketing-campaigns-sync", cron: "55 */6 * * *" },

  // ── Nightly recomputes / housekeeping (01:00–05:59) ─────────────────────
  "refresh-fx-daily": { path: "/api/cron/refresh-fx-daily", cron: "0 1 * * *" },
  "dev-os-fx-snapshot": { path: "/api/cron/dev-os-fx-snapshot", cron: "10 1 * * *" },
  "dev-os-market-signal-snapshot": { path: "/api/cron/dev-os-market-signal-snapshot", cron: "40 1 * * *" },
  "ai-aggregate-daily": { path: "/api/cron/ai-aggregate-daily", cron: "20 1 * * *" },
  "dev-os-ai-memory-aggregator": { path: "/api/cron/dev-os-ai-memory-aggregator", cron: "0 2 * * *" },
  "dev-os-failed-subscriptions-cleanup": { path: "/api/cron/dev-os-failed-subscriptions-cleanup", cron: "10 2 * * *" },
  "dev-os-api-log-cleanup": { path: "/api/cron/dev-os-api-log-cleanup", cron: "20 2 * * *" },
  "dev-os-rate-limit-cleanup": { path: "/api/cron/dev-os-rate-limit-cleanup", cron: "25 2 * * *" },
  "utm-touchpoint-cleanup": { path: "/api/cron/utm-touchpoint-cleanup", cron: "30 2 * * *" },
  "messaging-cleanup": { path: "/api/cron/messaging-cleanup", cron: "35 2 * * *" },
  "channel-commission-reconciliation": { path: "/api/cron/channel-commission-reconciliation", cron: "40 2 * * *" },
  "dev-os-profitability-recompute": { path: "/api/cron/dev-os-profitability-recompute", cron: "45 2 * * *" },
  "owner-visible-events-rebuild": { path: "/api/cron/owner-visible-events-rebuild", cron: "0 3 * * *" },
  "dev-os-wallet-recompute": { path: "/api/cron/dev-os-wallet-recompute", cron: "5 3 * * *" },
  "dev-os-baseline-variance-recompute": { path: "/api/cron/dev-os-baseline-variance-recompute", cron: "10 3 * * *" },
  "dev-os-balance-reconciliation": { path: "/api/cron/dev-os-balance-reconciliation", cron: "20 3 * * *" },
  "dev-os-critical-path-recompute": { path: "/api/cron/dev-os-critical-path-recompute", cron: "30 3 * * *" },
  "dev-os-vendor-performance": { path: "/api/cron/dev-os-vendor-performance", cron: "40 3 * * *" },
  "owner-booking-projection-rebuild": { path: "/api/cron/owner-booking-projection-rebuild", cron: "0 4 * * *" },
  "guest-request-attachments-cleanup": { path: "/api/cron/guest-request-attachments-cleanup", cron: "5 4 * * *" },
  "dev-os-executive-metrics-daily": { path: "/api/cron/dev-os-executive-metrics-daily", cron: "10 4 * * *" },
  "dev-os-resource-conflict-detector": { path: "/api/cron/dev-os-resource-conflict-detector", cron: "20 4 * * *" },
  "dev-os-self-sustaining-check": { path: "/api/cron/dev-os-self-sustaining-check", cron: "30 4 * * *" },
  "dev-os-usage-metrics-aggregation": { path: "/api/cron/dev-os-usage-metrics-aggregation", cron: "40 4 * * *" },
  "preventive-tasks": { path: "/api/cron/preventive-tasks", cron: "0 5 * * *" },
  "dev-os-productivity-aggregation": { path: "/api/cron/dev-os-productivity-aggregation", cron: "10 5 * * *" },
  "statement-transparency-rebuild": { path: "/api/cron/statement-transparency-rebuild", cron: "20 5 * * *" },
  "dev-os-pricing-apply": { path: "/api/cron/dev-os-pricing-apply", cron: "30 5 * * *" },
  "dev-os-late-fee-accrual": { path: "/api/cron/dev-os-late-fee-accrual", cron: "40 5 * * *" },

  // ── Morning (06:00–10:59): digests, alerts, client-facing ───────────────
  "owner-intel-daily": { path: "/api/cron/owner-intel-daily", cron: "0 6 * * *" },
  "ai-operations-summary": { path: "/api/cron/ai-operations-summary", cron: "5 6 * * *" },
  "dev-os-offline-queue-stats": { path: "/api/cron/dev-os-offline-queue-stats", cron: "10 6 * * *" },
  "dev-os-milestone-pre-invoice": { path: "/api/cron/dev-os-milestone-pre-invoice", cron: "20 6 * * *" },
  "dev-os-milestone-invoice": { path: "/api/cron/dev-os-milestone-invoice", cron: "30 6 * * *" },
  "dev-os-milestone-overdue": { path: "/api/cron/dev-os-milestone-overdue", cron: "40 6 * * *" },
  "dev-os-overdue-drawdown": { path: "/api/cron/dev-os-overdue-drawdown", cron: "50 6 * * *" },
  "low-stock-scan": { path: "/api/cron/low-stock-scan", cron: "0 7 * * *" },
  "dev-os-reservation-expiry": { path: "/api/cron/dev-os-reservation-expiry", cron: "10 7 * * *" },
  "dev-os-missing-site-report": { path: "/api/cron/dev-os-missing-site-report", cron: "20 7 * * *" },
  "dev-os-overdue-delivery": { path: "/api/cron/dev-os-overdue-delivery", cron: "30 7 * * *" },
  "dev-os-safety-escalation": { path: "/api/cron/dev-os-safety-escalation", cron: "40 7 * * *" },
  "notifications-digest": { path: "/api/cron/notifications-digest", cron: "0 8 * * *" },
  "dev-os-balance-alert": { path: "/api/cron/dev-os-balance-alert", cron: "10 8 * * *" },
  "ai-warn-thresholds": { path: "/api/cron/ai-warn-thresholds", cron: "20 8 * * *" },
  "period-close-reminder": { path: "/api/cron/period-close-reminder", cron: "30 8 * * *" },
  "subscription-warn-expiry": { path: "/api/cron/subscription-warn-expiry", cron: "40 8 * * *" },
  "trial-status": { path: "/api/cron/trial-status", cron: "45 8 * * *" },
  "trial-expiry-reminder": { path: "/api/cron/trial-expiry-reminder", cron: "50 8 * * *" },
  "compliance-expiry-alerts": { path: "/api/cron/compliance-expiry-alerts", cron: "0 8 * * *" },
  "identity-docs-retention": { path: "/api/cron/identity-docs-retention", cron: "30 3 * * *" },
  "dev-os-inventory-low-stock-alert": { path: "/api/cron/dev-os-inventory-low-stock-alert", cron: "0 9 * * *" },
  "dev-os-investor-request-escalation": { path: "/api/cron/dev-os-investor-request-escalation", cron: "3 9 * * *" },
  "dev-os-land-installment-due": { path: "/api/cron/dev-os-land-installment-due", cron: "6 9 * * *" },
  "dev-os-missed-followup-detector": { path: "/api/cron/dev-os-missed-followup-detector", cron: "9 9 * * *" },
  "dev-os-permit-expiry-alert": { path: "/api/cron/dev-os-permit-expiry-alert", cron: "12 9 * * *" },
  "dev-os-qa-qc-deadline-alert": { path: "/api/cron/dev-os-qa-qc-deadline-alert", cron: "15 9 * * *" },
  "dev-os-risk-elevation-alert": { path: "/api/cron/dev-os-risk-elevation-alert", cron: "18 9 * * *" },
  "dev-os-tax-classification-reminder": { path: "/api/cron/dev-os-tax-classification-reminder", cron: "21 9 * * *" },
  "dev-os-buyer-progress-reminder": { path: "/api/cron/dev-os-buyer-progress-reminder", cron: "30 9 * * *" },
  "owner-statement-auto-ack": { path: "/api/cron/owner-statement-auto-ack", cron: "0 10 * * *" },
  "guest-review-requests": { path: "/api/cron/guest-review-requests", cron: "10 10 * * *" },
  "subscription-advance-lifecycle": { path: "/api/cron/subscription-advance-lifecycle", cron: "20 10 * * *" },
  "subscription-attempt-renewal": { path: "/api/cron/subscription-attempt-renewal", cron: "30 10 * * *" },
  "subscription-archive-expired": { path: "/api/cron/subscription-archive-expired", cron: "40 10 * * *" },
  "billing-dunning": { path: "/api/cron/billing-dunning", cron: "10 10 * * *" },
  "subscription-purge-archived": { path: "/api/cron/subscription-purge-archived", cron: "50 10 * * *" },

  // ── Afternoon / evening ──────────────────────────────────────────────────
  "warm-routes": { path: "/api/cron/warm-routes", cron: "2-59/5 * * * *" },
  "dev-os-purchase-request-expiry": { path: "/api/cron/dev-os-purchase-request-expiry", cron: "0 18 * * *" },
  "dev-os-daily-construction-digest": { path: "/api/cron/dev-os-daily-construction-digest", cron: "0 22 * * *" },

  // ── Weekly (Mon = 1, Sun = 0) ────────────────────────────────────────────
  "owner-weekly-summaries": { path: "/api/cron/owner-weekly-summaries", cron: "0 8 * * 1" },
  "dev-os-manager-performance-recompute": { path: "/api/cron/dev-os-manager-performance-recompute", cron: "0 4 * * 1" },
  "dev-os-risk-radar-weekly": { path: "/api/cron/dev-os-risk-radar-weekly", cron: "0 7 * * 1" },
  "dev-os-distribution-preview": { path: "/api/cron/dev-os-distribution-preview", cron: "0 10 * * 1" },
  "dev-os-weekly-construction-plan": { path: "/api/cron/dev-os-weekly-construction-plan", cron: "0 18 * * 0" },

  // ── Monthly (1st) ────────────────────────────────────────────────────────
  "ai-period-rollover": { path: "/api/cron/ai-period-rollover", cron: "5 0 1 * *" },
  "dev-os-cashflow-autogenerate": { path: "/api/cron/dev-os-cashflow-autogenerate", cron: "0 3 1 * *" },
  "statements-monthly": { path: "/api/cron/statements-monthly", cron: "0 6 1 * *" },
  "dev-os-executive-digest-monthly": { path: "/api/cron/dev-os-executive-digest-monthly", cron: "15 6 1 * *" },
  "dev-os-project-cycle-advisory": { path: "/api/cron/dev-os-project-cycle-advisory", cron: "30 6 1 * *" },
  // 09:00 Bali = 01:00 UTC on the 1st — the job derives "prior month" from
  // the UTC date, so it must run after UTC midnight.
  "dev-os-tax-period-report": { path: "/api/cron/dev-os-tax-period-report", cron: "0 9 1 * *" },
  "ai-stripe-sync": { path: "/api/cron/ai-stripe-sync", cron: "0 11 1 * *" },
};

/** Cron routes deliberately NOT scheduled, with the reason. */
export const SCHEDULE_EXCLUDED: Record<string, string> = {
  "health": "public uptime probe for external monitors, not a job",
  "run-all": "fan-out over jobs that already have their own schedule — would double-run them",
};

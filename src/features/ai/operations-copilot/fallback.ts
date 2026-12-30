/**
 * Deterministic fallback summary. Pure — no DB, no `server-only` import.
 * Drives:
 *   • the dashboard render when ANTHROPIC_API_KEY is missing or
 *     AI_DRY_RUN=1
 *   • the safe path when the model errors / returns invalid JSON
 *
 * The fallback never surprises operators: every claim it makes is a
 * direct readout of the snapshot we already have on screen.
 */

import type { CopilotResponse, OperationsSnapshot, RiskLevel } from "./types";

const HIGH_RISK_THRESHOLD = {
  conflicts: 3,
  failedJobs: 2,
  lowStock: 8,
};

const ELEVATED_THRESHOLD = {
  conflicts: 1,
  failedJobs: 1,
  lowStock: 3,
  overdue: 5,
};

export function computeFallbackRiskLevel(
  snapshot: OperationsSnapshot,
): RiskLevel {
  const m = snapshot.metrics;
  if (
    m.bookingConflicts >= HIGH_RISK_THRESHOLD.conflicts ||
    m.failedJobsLast24h >= HIGH_RISK_THRESHOLD.failedJobs ||
    m.lowStockItems >= HIGH_RISK_THRESHOLD.lowStock
  ) {
    return "high";
  }
  if (
    m.bookingConflicts >= ELEVATED_THRESHOLD.conflicts ||
    m.failedJobsLast24h >= ELEVATED_THRESHOLD.failedJobs ||
    m.lowStockItems >= ELEVATED_THRESHOLD.lowStock ||
    m.overdueTasks >= ELEVATED_THRESHOLD.overdue
  ) {
    return "elevated";
  }
  return "normal";
}

export function deterministicFallbackSummary(
  snapshot: OperationsSnapshot,
): CopilotResponse {
  const m = snapshot.metrics;
  const riskLevel = computeFallbackRiskLevel(snapshot);

  const highlights: CopilotResponse["highlights"] = [
    {
      title: `Open tasks: ${m.openTasks}`,
      detail: `${m.overdueTasks} urgent or late. Arrivals today: ${m.todaysCheckins}, departures: ${m.todaysCheckouts}.`,
      source: "getOperationsMetrics",
    },
    {
      title: `Messages waiting to go out: ${m.queuedNotifications}`,
      detail: "They go out by themselves within a few minutes.",
      source: "notification_queue",
    },
  ];

  const risks: CopilotResponse["risks"] = [];
  if (m.bookingConflicts > 0) {
    risks.push({
      title: `${m.bookingConflicts} double booking${m.bookingConflicts === 1 ? "" : "s"} to sort out`,
      detail:
        snapshot.conflicts
          .slice(0, 3)
          .map((c) => c.detail)
          .join("; ") || "Open the calendar sync page.",
      source: `listBookingConflicts(${snapshot.conflicts.length})`,
    });
  }
  if (m.failedJobsLast24h > 0) {
    risks.push({
      title: `${m.failedJobsLast24h} automatic job${m.failedJobsLast24h === 1 ? "" : "s"} did not run in the last day`,
      detail:
        snapshot.jobRuns
          .filter((j) => j.status === "failed")
          .slice(0, 3)
          .map((j) => j.jobKey)
          .join(", ") || "Open the automatic jobs page.",
      source: `listJobRuns(failed)`,
    });
  }
  if (m.lowStockItems > 0) {
    risks.push({
      title: `${m.lowStockItems} thing${m.lowStockItems === 1 ? "" : "s"} running low in stock`,
      detail:
        snapshot.lowStock
          .slice(0, 3)
          .map((i) => `${i.itemName} (${i.onHand}/${i.parLevel})`)
          .join("; ") || "Open the stock page.",
      source: `listLowStockItems(${snapshot.lowStock.length})`,
    });
  }

  const recommendedActions: CopilotResponse["recommendedActions"] = [];
  if (m.bookingConflicts > 0) {
    recommendedActions.push({
      title: "Sort out the double bookings",
      detail: "Open each one and decide which booking stays.",
      source: "/dashboard/bookings/sync",
    });
  }
  if (m.failedJobsLast24h > 0) {
    recommendedActions.push({
      title: "Look at the jobs that did not run",
      detail: "Start them again. If one fails twice, tell the person who looks after the system.",
      source: "/dashboard/jobs",
    });
  }
  if (m.lowStockItems > 0) {
    recommendedActions.push({
      title: "Order what is running low",
      detail: "Make an order, or bring some from another villa.",
      source: "/dashboard/inventory",
    });
  }
  if (recommendedActions.length === 0) {
    recommendedActions.push({
      title: "Nothing has to be done today",
      detail: "Everything looks as usual.",
      source: "fallback",
    });
  }

  const title =
    riskLevel === "high"
      ? "Something needs you today"
      : riskLevel === "elevated"
        ? "A few things to look at"
        : "A calm day";

  const some = (n: number, one: string, many: string) => (n === 0 ? null : `${n} ${n === 1 ? one : many}`);
  const waits = [
    some(m.bookingConflicts, "double booking", "double bookings"),
    some(m.lowStockItems, "thing running low", "things running low"),
    some(m.failedJobsLast24h, "automatic job that did not run", "automatic jobs that did not run"),
    some(m.queuedNotifications, "message waiting to go out", "messages waiting to go out"),
  ].filter(Boolean);
  const executiveSummary = [
    `Today ${m.todaysCheckins} ${m.todaysCheckins === 1 ? "guest arrives" : "guests arrive"} and ${m.todaysCheckouts} ${m.todaysCheckouts === 1 ? "leaves" : "leave"}.`,
    `The team has ${m.openTasks} open ${m.openTasks === 1 ? "task" : "tasks"}, ${m.overdueTasks} of them urgent.`,
    waits.length > 0 ? `Also: ${waits.join(", ")}.` : "Nothing else waits.",
  ].join(" ");

  return {
    title,
    executiveSummary,
    riskLevel,
    highlights,
    risks,
    recommendedActions,
  };
}

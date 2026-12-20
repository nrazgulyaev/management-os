import { Badge } from "@/components/ui/badge";
import {
  TRIAGE_LABEL,
  PRIORITY_TO_TRIAGE,
  formatSlaRemaining,
  isTriageLevel,
} from "@/features/maintenance/triage-pure";
import { computeSlaStatus, type TicketPriority } from "@/features/maintenance/sla";

const TONE = {
  emergency: "danger",
  today: "warning",
  this_week: "info",
  whenever: "neutral",
} as const;

const CLOSED = new Set(["resolved", "closed", "cancelled"]);

/** Triage level badge + time-to-SLA. Untriaged tickets show "Needs triage". */
export function TriageBadge({
  triageLevel,
  severity,
  status,
  reportedAt,
}: {
  triageLevel: string | null;
  severity: string;
  status: string;
  reportedAt: string;
}) {
  const open = !CLOSED.has(status);
  const level = isTriageLevel(triageLevel)
    ? triageLevel
    : PRIORITY_TO_TRIAGE[severity as TicketPriority];
  const sla =
    open && level
      ? computeSlaStatus({ priority: severity as TicketPriority, openedAt: reportedAt })
      : null;
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      {isTriageLevel(triageLevel) ? (
        <Badge tone={TONE[triageLevel]}>{TRIAGE_LABEL[triageLevel]}</Badge>
      ) : open ? (
        <Badge tone="neutral">Needs triage</Badge>
      ) : null}
      {sla && (
        <span
          className={
            "text-[11px] tabular-nums " +
            (sla.status === "breached"
              ? "text-danger"
              : sla.status === "at-risk"
                ? "text-warning"
                : "text-ink-tertiary")
          }
        >
          {formatSlaRemaining(sla.remainingMs)}
        </span>
      )}
    </span>
  );
}

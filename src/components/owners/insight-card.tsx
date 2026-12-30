"use client";

import * as React from "react";
import { type RiskLevel } from "./risk-pill";

/** The strongest warning sign about an owner, with what to do about it. */
export interface OwnerInsight {
  id: string;
  kind: string;
  level: RiskLevel;
  /** Plain-English explanation. */
  message: React.ReactNode;
  /** ISO timestamp the signal fired. */
  firedAt: string;
}

export interface InsightCardProps {
  insight: OwnerInsight;
  onSchedule?: () => void;
  onDismiss?: () => void;
  className?: string;
}

const HEADLINE: Record<string, string> = {
  payout_drift: "Income is falling",
  occupancy_regression: "Fewer nights booked",
  portal_disengagement: "Stopped opening the cabinet",
  statement_dispute: "Disagrees with the statements",
  maintenance_escalation: "Repairs take long",
};

export function InsightCard({ insight, onSchedule, onDismiss, className }: InsightCardProps) {
  return (
    <section className={`owner-alert${className ? ` ${className}` : ""}`} data-level={insight.level}>
      <div>
        <h2>{HEADLINE[insight.kind] ?? "Worth a look"}</h2>
        <p>{insight.message}.</p>
      </div>
      {(onSchedule || onDismiss) && (
        <div className="acts">
          {onSchedule && <button type="button" className="btn btn-accent btn-sm" onClick={onSchedule}>Plan a call</button>}
          {onDismiss && <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Not a problem</button>}
        </div>
      )}
    </section>
  );
}

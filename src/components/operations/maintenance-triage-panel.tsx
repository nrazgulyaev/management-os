"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { triageMaintenanceTicketAction } from "@/features/operations/actions";
import { TRIAGE_LABEL, TRIAGE_TO_PRIORITY, TRIAGE_LEVELS, type TriageLevel } from "@/features/maintenance/triage-pure";
import { SLA_TARGET_MS } from "@/features/maintenance/sla";
import { selectCls, textareaCls } from "@/components/admin/form-shell";

function slaText(level: TriageLevel): string {
  const ms = SLA_TARGET_MS[TRIAGE_TO_PRIORITY[level]];
  const h = ms / 3600_000;
  return h >= 48 ? `${Math.round(h / 24)} days` : `${h} hours`;
}

export function MaintenanceTriagePanel({
  ticketId,
  suggestedLevel,
  suggestedReason,
  guestInHouse,
  currentLevel,
  currentReason,
  triagedAt,
  disabled,
}: {
  ticketId: string;
  suggestedLevel: TriageLevel;
  suggestedReason: string;
  guestInHouse: boolean;
  currentLevel: TriageLevel | null;
  currentReason: string | null;
  triagedAt: string | null;
  disabled: boolean;
}) {
  const [level, setLevel] = useState<TriageLevel>(currentLevel ?? suggestedLevel);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const overridden = level !== suggestedLevel;

  const submit = () => {
    setError(null);
    setSaved(false);
    start(async () => {
      const fd = new FormData();
      fd.set("id", ticketId);
      fd.set("level", level);
      fd.set("reason", reason);
      const res = await triageMaintenanceTicketAction(null, fd);
      if (!res.ok) setError(res.error);
      else setSaved(true);
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-2">
        Suggested: <strong>{TRIAGE_LABEL[suggestedLevel]}</strong> (SLA {slaText(suggestedLevel)}).{" "}
        <span className="text-ink-3">
          {suggestedReason}. Rule-based suggestion from category and keywords
          {guestInHouse ? ", guest currently in house" : ""}; you decide.
        </span>
      </p>
      {currentLevel && triagedAt && (
        <p className="text-xs text-ink-3">
          Confirmed as {TRIAGE_LABEL[currentLevel]} on {triagedAt.slice(0, 16).replace("T", " ")}
          {currentReason ? ` — ${currentReason}` : ""}
        </p>
      )}
      {!disabled && (
        <>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              className={selectCls}
              value={level}
              onChange={(e) => setLevel(e.target.value as TriageLevel)}
              disabled={pending}
              aria-label="Triage level"
            >
              {TRIAGE_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {TRIAGE_LABEL[l]} — SLA {slaText(l)}
                </option>
              ))}
            </select>
            <Button size="sm" disabled={pending} onClick={submit}>
              {overridden ? "Override and confirm" : currentLevel ? "Re-confirm" : "Confirm triage"}
            </Button>
          </div>
          {overridden && (
            <textarea
              className={textareaCls}
              rows={2}
              placeholder="Why are you changing the suggested level?"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
      {saved && <p className="text-xs text-ok">Triage saved. Ticket priority is now {TRIAGE_TO_PRIORITY[level].toUpperCase()}.</p>}
    </div>
  );
}

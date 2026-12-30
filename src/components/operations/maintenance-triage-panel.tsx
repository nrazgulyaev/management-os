"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { triageMaintenanceTicketAction } from "@/features/operations/actions";
import { TRIAGE_LABEL, TRIAGE_TO_PRIORITY, TRIAGE_LEVELS, type TriageLevel } from "@/features/maintenance/triage-pure";
import { SLA_TARGET_MS } from "@/features/maintenance/sla";
import { stayMoment } from "@/lib/stay-dates";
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
  currentLevel,
  currentReason,
  triagedAt,
  disabled,
}: {
  ticketId: string;
  suggestedLevel: TriageLevel;
  suggestedReason: string;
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
      <p className="case-text">
        We suggest <strong>{TRIAGE_LABEL[suggestedLevel].toLowerCase()}</strong>, fixed within {slaText(suggestedLevel)}. Why: {suggestedReason}.
      </p>
      {currentLevel && triagedAt && (
        <p className="case-none">
          Confirmed as {TRIAGE_LABEL[currentLevel].toLowerCase()} on {stayMoment(triagedAt)}
          {currentReason ? `. ${currentReason}` : ""}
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
                  {TRIAGE_LABEL[l]}, within {slaText(l)}
                </option>
              ))}
            </select>
            <Button size="sm" disabled={pending} onClick={submit}>
              {overridden ? "Change and confirm" : currentLevel ? "Confirm again" : "Confirm"}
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
      {saved && <p className="text-xs text-ok">Saved.</p>}
    </div>
  );
}

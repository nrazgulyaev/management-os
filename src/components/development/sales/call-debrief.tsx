"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  DEBRIEF_OUTCOMES,
  DEBRIEF_OUTCOME_LABEL,
  isDebriefOutcome,
  suggestedFollowUpDays,
  suggestedStatus,
  type DebriefOutcome,
} from "@/lib/development/sales/my-day-pure";
import { LEAD_STAGE_TRANSITIONS } from "@/lib/development/server/lead-stage-machine";
import { LEAD_STATUS_LABEL, type LeadStatus } from "@/lib/development/server/leads-constants";
import { submitCallDebrief } from "@/lib/development/server/sales/my-day-actions";

/** Bali (WITA) calendar day, `plusDays` from today. */
function baliDay(plusDays: number): string {
  return new Date(Date.now() + 8 * 3_600_000 + plusDays * 86_400_000).toISOString().slice(0, 10);
}

/**
 * One-card post-call debrief: outcome, notes, next step, optional follow-up
 * date and optional status change — saved with one click.
 */
export function CallDebrief({
  contactRoleId,
  leadName,
  leadStatus,
  onDone,
  defaultOpen = false,
}: {
  contactRoleId: string;
  leadName: string;
  leadStatus: string | null;
  onDone?: () => void;
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [pending, start] = useTransition();
  const [outcome, setOutcome] = useState<DebriefOutcome>("reached");
  const [notes, setNotes] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [nextDate, setNextDate] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const statusOptions = (leadStatus && leadStatus in LEAD_STAGE_TRANSITIONS
    ? LEAD_STAGE_TRANSITIONS[leadStatus as LeadStatus]
    : []) as LeadStatus[];

  function pickOutcome(v: string) {
    if (!isDebriefOutcome(v)) return;
    setOutcome(v);
    const days = suggestedFollowUpDays(v);
    if (!nextDate && days !== null) setNextDate(baliDay(days));
    const s = suggestedStatus(v);
    if (!status && s && statusOptions.includes(s)) setStatus(s);
  }

  function save() {
    setError(null);
    start(async () => {
      const r = await submitCallDebrief({ contactRoleId, outcome, notes, nextStep, nextTaskDate: nextDate, newStatus: status });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setSaved(
        `Call saved${r.taskCreated ? ", follow-up task created" : ""}${r.statusChanged ? ", status updated" : ""}.${r.warning ? ` ${r.warning}` : ""}`,
      );
      setNotes(""); setNextStep(""); setNextDate(""); setStatus(""); setOpen(false);
      router.refresh();
      onDone?.();
    });
  }

  if (!open) {
    return (
      <div className="flex flex-col gap-1">
        <Button type="button" variant="secondary" size="sm" onClick={() => { setSaved(null); setOpen(true); }}>
          <Phone className="w-3.5 h-3.5" strokeWidth={1.75} /> Log call
        </Button>
        {saved && <span className="text-[11px] text-ok">{saved}</span>}
      </div>
    );
  }

  return (
    <div className="rounded-md border border-line-soft bg-surface p-4 flex flex-col gap-3 w-full max-w-[560px]">
      <span className="text-label">Call with {leadName}</span>
      <Field label="Outcome">
        <select className={selectCls} value={outcome} onChange={(e) => pickOutcome(e.target.value)}>
          {DEBRIEF_OUTCOMES.map((o) => (
            <option key={o} value={o}>{DEBRIEF_OUTCOME_LABEL[o]}</option>
          ))}
        </select>
      </Field>
      <Field label="Notes">
        <textarea className={textareaCls} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was said, objections, budget, timing…" />
      </Field>
      <Field label="Next step">
        <input className={inputCls} value={nextStep} onChange={(e) => setNextStep(e.target.value)} placeholder="e.g. Send floor plans for Villa 4" maxLength={280} />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Follow-up task date (optional)">
          <input type="date" className={inputCls} value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
        </Field>
        <Field label="Move lead to (optional)">
          <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)} disabled={statusOptions.length === 0}>
            <option value="">Keep as {leadStatus ? (LEAD_STATUS_LABEL[leadStatus as LeadStatus] ?? leadStatus) : "is"}</option>
            {statusOptions.map((s) => (
              <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>
            ))}
          </select>
        </Field>
      </div>
      {error && <div className="rounded-sm border border-danger/30 bg-danger-weak/40 px-3 py-2 text-xs text-ink">{error}</div>}
      <div className="flex gap-2">
        <Button type="button" size="sm" onClick={save} disabled={pending}>{pending ? "Saving…" : "Save call"}</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
      </div>
      <p className="text-[11px] text-ink-3 m-0">Saved as a real call on the lead's timeline, so it counts as the first reply for speed-to-lead.</p>
    </div>
  );
}

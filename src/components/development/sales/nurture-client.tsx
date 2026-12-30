"use client";

import { askConfirm } from "@/components/ui/ask";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowDown, ArrowUp, Mail, MessageCircle, Pause, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  PLACEHOLDERS,
  SEND_STATUS_LABEL,
  SKIP_REASON_LABEL,
  STOP_REASON_LABEL,
  firstNameOf,
  renderTemplate,
  unknownPlaceholders,
  type SlaSettings,
} from "@/lib/development/sales/nurture-pure";
import {
  archiveSequenceAction,
  createSequenceAction,
  deleteStepAction,
  enrollLeadsAction,
  moveStepAction,
  saveSlaSettingsAction,
  saveStepAction,
  setLeadOptOutAction,
  setSequenceActiveAction,
  stopEnrollmentAction,
  updateSequenceAction,
} from "@/lib/development/server/sales/nurture-actions";
import type { EnrollmentRow, SequenceRow, StepRow } from "@/lib/development/server/sales/nurture";
import { formatDate } from "@/lib/utils";

type R = { ok: boolean; error?: string };

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const run = <T extends R>(fn: () => Promise<T>, onOk?: (r: T) => void) => {
    setError(null);
    setNotice(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else onOk?.(r);
      router.refresh();
    });
  };
  return { pending, error, notice, setNotice, run, router };
}

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const toMin = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

// ---------------------------------------------------------------------------
// Speed to lead settings
// ---------------------------------------------------------------------------
export function SlaSettingsForm({ settings }: { settings: SlaSettings }) {
  const { pending, error, notice, setNotice, run } = useRun();
  const [target, setTarget] = useState(settings.targetMinutes);
  const [workOnly, setWorkOnly] = useState(settings.workingHoursOnly);
  const [start, setStart] = useState(hm(settings.workStartMinute));
  const [end, setEnd] = useState(hm(settings.workEndMinute));
  const [alerts, setAlerts] = useState(settings.alertsEnabled);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Reply within (minutes)">
          <input type="number" min={5} max={2880} className={`${inputCls} w-[120px]`} value={target} onChange={(e) => setTarget(Number(e.target.value))} />
        </Field>
        <label className="flex items-center gap-2 text-[13px] text-ink-2 pb-2">
          <input type="checkbox" checked={workOnly} onChange={(e) => setWorkOnly(e.target.checked)} />
          Count working hours only
        </label>
        {workOnly ? (
          <>
            <Field label="From">
              <input type="time" className={`${inputCls} w-[110px]`} value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label="To">
              <input type="time" className={`${inputCls} w-[110px]`} value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
          </>
        ) : null}
        <label className="flex items-center gap-2 text-[13px] text-ink-2 pb-2">
          <input type="checkbox" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} />
          Alert the team when a new lead waits too long
        </label>
        <Button
          size="sm"
          disabled={pending}
          onClick={() =>
            run(
              () => saveSlaSettingsAction({ targetMinutes: target, workingHoursOnly: workOnly, workStartMinute: toMin(start), workEndMinute: toMin(end), alertsEnabled: alerts }),
              () => setNotice("Saved"),
            )
          }
        >
          Save
        </Button>
      </div>
      <p className="text-[11px] text-ink-3 leading-snug">
        Working hours are Bali time on Indonesian business days (weekends, national holidays and your company closed days are skipped).
        A lead counts as answered at the first logged call, message or email, or when someone moves it out of “new”. Automatic
        follow-ups don&apos;t count. Alerts go to the lead&apos;s owner, or to sales managers and directors.
      </p>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {notice ? <p className="text-sm text-ink-2">{notice}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// New sequence
// ---------------------------------------------------------------------------
export function NewSequenceForm({ projects }: { projects: Array<{ id: string; name: string }> }) {
  const { pending, error, run, router } = useRun();
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState("");
  const [starter, setStarter] = useState(true);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Name">
          <input className={`${inputCls} w-[260px]`} placeholder="e.g. New enquiry — 7 days" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Project">
          <select className={`${selectCls} w-[200px]`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-[13px] text-ink-2 pb-2">
          <input type="checkbox" checked={starter} onChange={(e) => setStarter(e.target.checked)} />
          Start from a 3-step example
        </label>
        <Button
          size="sm"
          disabled={pending || name.trim().length < 2}
          onClick={() =>
            run(
              () => createSequenceAction({ name: name.trim(), projectId: projectId || null, withStarterSteps: starter }),
              (r) => router.push(`/development-os/sales/nurture/${(r as { sequenceId: string }).sequenceId}`),
            )
          }
        >
          <Plus className="w-4 h-4" strokeWidth={1.75} /> New sequence
        </Button>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sequence header (settings + on/off)
// ---------------------------------------------------------------------------
export function SequenceSettings({ sequence, projects }: { sequence: SequenceRow; projects: Array<{ id: string; name: string }> }) {
  const { pending, error, notice, setNotice, run, router } = useRun();
  const [name, setName] = useState(sequence.name);
  const [description, setDescription] = useState(sequence.description ?? "");
  const [projectId, setProjectId] = useState(sequence.projectId ?? "");
  const [auto, setAuto] = useState(sequence.autoEnrollNewLeads);
  return (
    <div className="card px-5 py-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <HandoffBadge tone={sequence.isActive ? "ok" : "soft"}>{sequence.isActive ? "On — sending" : "Off — not sending"}</HandoffBadge>
          <span className="text-[12px] text-ink-3">
            {sequence.active} running · {sequence.completed} finished · {sequence.replied} replied · {sequence.sent} messages sent
          </span>
        </div>
        <div className="flex items-center gap-2">
          {sequence.isActive ? (
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => setSequenceActiveAction({ sequenceId: sequence.id, active: false }))}>
              <Pause className="w-4 h-4" strokeWidth={1.75} /> Switch off
            </Button>
          ) : (
            <Button size="sm" disabled={pending} onClick={() => run(() => setSequenceActiveAction({ sequenceId: sequence.id, active: true }))}>
              <Play className="w-4 h-4" strokeWidth={1.75} /> Switch on
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={async () => {
              if ((await askConfirm("Archive this sequence? Running follow-ups stop.", "Archive"))) {
                run(() => archiveSequenceAction({ sequenceId: sequence.id }), () => router.push("/development-os/sales/nurture"));
              }
            }}
          >
            Archive
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Name">
          <input className={`${inputCls} w-[260px]`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Project">
          <select className={`${selectCls} w-[200px]`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Description">
          <input className={`${inputCls} w-[280px]`} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-[13px] text-ink-2 pb-2">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          Add every new lead automatically
        </label>
        <Button
          size="sm"
          variant="secondary"
          disabled={pending || name.trim().length < 2}
          onClick={() =>
            run(
              () => updateSequenceAction({ sequenceId: sequence.id, name: name.trim(), description: description || null, projectId: projectId || null, autoEnrollNewLeads: auto }),
              () => setNotice("Saved"),
            )
          }
        >
          Save
        </Button>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {notice ? <p className="text-sm text-ink-2">{notice}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------
function delayLabel(h: number, first: boolean): string {
  if (h === 0) return first ? "Right after enrolling" : "Right after the previous step";
  const base = h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`;
  return `${base} after ${first ? "enrolling" : "the previous step"}`;
}

const SAMPLE = { first_name: "Anna", full_name: "Anna Schmidt", project: "Your project", company: "Your company" };

function StepEditor({
  sequenceId,
  step,
  first,
  onDone,
}: {
  sequenceId: string;
  step: StepRow | null;
  first: boolean;
  onDone: () => void;
}) {
  const { pending, error, run } = useRun();
  const [channel, setChannel] = useState<"whatsapp" | "email">(step?.channel ?? "whatsapp");
  const [days, setDays] = useState(step ? Math.floor(step.delayHours / 24) : 2);
  const [hours, setHours] = useState(step ? step.delayHours % 24 : 0);
  const [subject, setSubject] = useState(step?.subject ?? "");
  const [body, setBody] = useState(step?.body ?? "");
  const [sid, setSid] = useState(step?.whatsappContentSid ?? "");
  const unknown = unknownPlaceholders(`${subject} ${body}`);
  return (
    <div className="flex flex-col gap-3 rounded-md border border-accent/30 bg-muted/30 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Channel">
          <select className={`${selectCls} w-[140px]`} value={channel} onChange={(e) => setChannel(e.target.value as "whatsapp" | "email")}>
            <option value="whatsapp">WhatsApp</option>
            <option value="email">Email</option>
          </select>
        </Field>
        <Field label={first ? "Wait after enrolling" : "Wait after previous step"}>
          <div className="flex items-center gap-1.5">
            <input type="number" min={0} max={90} className={`${inputCls} w-[70px]`} value={days} onChange={(e) => setDays(Number(e.target.value))} />
            <span className="text-[12px] text-ink-3">days</span>
            <input type="number" min={0} max={23} className={`${inputCls} w-[70px]`} value={hours} onChange={(e) => setHours(Number(e.target.value))} />
            <span className="text-[12px] text-ink-3">hours</span>
          </div>
        </Field>
      </div>
      {channel === "email" ? (
        <Field label="Subject">
          <input className={inputCls} value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
        </Field>
      ) : null}
      <Field label="Message">
        <textarea className={`${textareaCls} min-h-[120px]`} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <div className="text-[11px] text-ink-3">
        Placeholders: {PLACEHOLDERS.map((p) => `{{${p}}}`).join(" · ")}
        {unknown.length ? <span className="text-danger"> — unknown: {unknown.map((u) => `{{${u}}}`).join(", ")}</span> : null}
      </div>
      {channel === "whatsapp" ? (
        <Field label="Approved WhatsApp template SID (optional)">
          <input className={`${inputCls} font-mono`} placeholder="HX…" value={sid} onChange={(e) => setSid(e.target.value.trim())} />
          <span className="text-[11px] text-ink-3 mt-1 block leading-snug">
            WhatsApp only allows free text within 24 hours of the buyer&apos;s last message. Outside that window this step is sent
            as the approved Twilio template ({"{{1}}"} = first name, {"{{2}}"} = project); without one it is skipped and marked
            “not sent”.
          </span>
        </Field>
      ) : null}
      <div className="rounded-md border border-line-soft bg-surface px-3 py-2.5">
        <div className="text-[10px] uppercase tracking-wide text-ink-3 mb-1">Preview</div>
        {channel === "email" ? <div className="text-[13px] font-medium text-ink mb-1">{renderTemplate(subject, SAMPLE)}</div> : null}
        <div className="text-[13px] text-ink-2 whitespace-pre-line">{renderTemplate(body, SAMPLE) || "—"}</div>
        {channel === "email" ? <div className="text-[11px] text-ink-3 mt-2">+ an unsubscribe link is added to every email.</div> : null}
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={pending || body.trim().length < 2 || unknown.length > 0}
          onClick={() =>
            run(
              () =>
                saveStepAction({
                  sequenceId,
                  stepId: step?.id ?? null,
                  channel,
                  delayHours: Math.max(0, days) * 24 + Math.max(0, hours),
                  subject: channel === "email" ? subject : null,
                  body,
                  whatsappContentSid: channel === "whatsapp" && sid ? sid : null,
                }),
              onDone,
            )
          }
        >
          Save step
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function StepsEditor({ sequenceId, steps }: { sequenceId: string; steps: StepRow[] }) {
  const { pending, error, run } = useRun();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-2">
        {steps.map((s, i) =>
          editing === s.id ? (
            <li key={s.id}>
              <StepEditor sequenceId={sequenceId} step={s} first={i === 0} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li key={s.id} className="card px-4 py-3 flex gap-3">
              <div className="flex flex-col items-center gap-1 pt-0.5">
                <span className="font-mono text-[11px] text-ink-3">{s.stepOrder}</span>
                {s.channel === "whatsapp" ? (
                  <MessageCircle className="w-4 h-4 text-ink-3" strokeWidth={1.75} />
                ) : (
                  <Mail className="w-4 h-4 text-ink-3" strokeWidth={1.75} />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[11px] text-ink-3">
                  {s.channel === "whatsapp" ? "WhatsApp" : "Email"} · {delayLabel(s.delayHours, i === 0)}
                  {s.channel === "whatsapp" ? (s.whatsappContentSid ? " · template set" : " · no template (sent only inside 24h window)") : ""}
                </div>
                {s.subject ? <div className="text-[13px] font-medium text-ink mt-1">{s.subject}</div> : null}
                <div className="text-[13px] text-ink-2 mt-1 whitespace-pre-line line-clamp-4">{s.body}</div>
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <button type="button" className="text-[12px] text-ink underline-offset-2 hover:underline" onClick={() => setEditing(s.id)}>
                  Edit
                </button>
                <div className="flex gap-1">
                  <button type="button" aria-label="Move up" disabled={pending || i === 0} className="p-1 text-ink-3 hover:text-ink disabled:opacity-30" onClick={() => run(() => moveStepAction({ sequenceId, stepId: s.id, direction: "up" }))}>
                    <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                  <button type="button" aria-label="Move down" disabled={pending || i === steps.length - 1} className="p-1 text-ink-3 hover:text-ink disabled:opacity-30" onClick={() => run(() => moveStepAction({ sequenceId, stepId: s.id, direction: "down" }))}>
                    <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete step"
                    disabled={pending}
                    className="p-1 text-ink-3 hover:text-danger"
                    onClick={async () => (await askConfirm("Delete this step?", "Delete", { danger: true })) && run(() => deleteStepAction({ sequenceId, stepId: s.id }))}
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            </li>
          ),
        )}
      </ol>
      {editing === "new" ? (
        <StepEditor sequenceId={sequenceId} step={null} first={steps.length === 0} onDone={() => setEditing(null)} />
      ) : (
        <div>
          <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
            <Plus className="w-4 h-4" strokeWidth={1.75} /> Add step
          </Button>
        </div>
      )}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Enroll + enrollments
// ---------------------------------------------------------------------------
export function EnrollPicker({
  sequenceId,
  leads,
}: {
  sequenceId: string;
  leads: Array<{ roleId: string; name: string; status: string; projectName: string | null; optedOut: boolean; startedAt: string }>;
}) {
  const { pending, error, notice, setNotice, run } = useRun();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const shown = useMemo(
    () => leads.filter((l) => !q || l.name.toLowerCase().includes(q.toLowerCase()) || (l.projectName ?? "").toLowerCase().includes(q.toLowerCase())),
    [leads, q],
  );
  const toggle = (id: string) =>
    setPicked((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  if (leads.length === 0) return <p className="text-[12px] text-ink-3">No open leads to add.</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inputCls} w-[240px]`} placeholder="Search leads" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button
          size="sm"
          disabled={pending || picked.size === 0}
          onClick={() =>
            run(
              () => enrollLeadsAction({ sequenceId, contactRoleIds: [...picked] }),
              (r) => {
                const x = r as unknown as { enrolled: number; skipped: number };
                setPicked(new Set());
                setNotice(`Added ${x.enrolled}${x.skipped ? ` · ${x.skipped} skipped (closed, unsubscribed or already in)` : ""}`);
              },
            )
          }
        >
          Add {picked.size || ""} to sequence
        </Button>
      </div>
      <div className="max-h-[280px] overflow-y-auto rounded-md border border-line-soft divide-y divide-line-soft">
        {shown.map((l) => (
          <label key={l.roleId} className={`flex items-center gap-3 px-3 py-2 text-[13px] ${l.optedOut ? "opacity-50" : "cursor-pointer hover:bg-muted/40"}`}>
            <input type="checkbox" disabled={l.optedOut} checked={picked.has(l.roleId)} onChange={() => toggle(l.roleId)} />
            <span className="flex-1 min-w-0 truncate text-ink">{l.name}</span>
            <span className="text-[11px] text-ink-3 truncate max-w-[160px]">{l.projectName ?? "—"}</span>
            <span className="text-[11px] text-ink-3 w-[110px] text-right">{l.optedOut ? "unsubscribed" : l.status.replace(/_/g, " ")}</span>
          </label>
        ))}
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {notice ? <p className="text-sm text-ink-2">{notice}</p> : null}
    </div>
  );
}

function sendTone(status: string): "ok" | "warn" | "danger" | "soft" {
  if (status === "sent") return "ok";
  if (status === "failed") return "danger";
  if (status === "skipped" || status === "dry_run") return "warn";
  return "soft";
}

export function EnrollmentsTable({ enrollments, showSequence }: { enrollments: EnrollmentRow[]; showSequence?: boolean }) {
  const { pending, error, run } = useRun();
  if (enrollments.length === 0) return <p className="text-[12px] text-ink-3">Nobody in this sequence yet.</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-md border border-line-soft">
        <table className="data">
          <thead>
            <tr>
              <th>{showSequence ? "Sequence" : "Lead"}</th>
              <th>Status</th>
              <th>Messages</th>
              <th>Next</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {enrollments.map((e) => (
              <tr key={e.id}>
                <td className="row-title">
                  {showSequence ? (
                    <Link href={`/development-os/sales/nurture/${e.sequenceId}`} className="hover:underline underline-offset-2">{e.sequenceName}</Link>
                  ) : (
                    <Link href={`/development-os/sales/${e.contactRoleId}`} className="hover:underline underline-offset-2">{e.leadName}</Link>
                  )}
                  <span className="block text-[11px] text-ink-3 font-normal">since {formatDate(e.enrolledAt, "short")}</span>
                </td>
                <td>
                  <HandoffBadge tone={e.status === "active" ? "gold" : e.stopReason === "replied" ? "ok" : "soft"}>
                    {e.status === "active" ? "Running" : e.status === "completed" ? "Finished" : STOP_REASON_LABEL[e.stopReason ?? ""] ?? "Stopped"}
                  </HandoffBadge>
                </td>
                <td>
                  <div className="flex flex-wrap gap-1">
                    {e.sends.length === 0 ? <span className="text-[12px] text-ink-3">—</span> : null}
                    {e.sends.map((s) => (
                      <span key={s.stepOrder} title={`${SEND_STATUS_LABEL[s.status] ?? s.status}${s.reason ? ` — ${SKIP_REASON_LABEL[s.reason] ?? s.reason}` : ""}`}>
                        <HandoffBadge tone={sendTone(s.status)}>
                          {s.stepOrder}·{s.channel === "whatsapp" ? "WA" : "Email"} {s.status === "sent" ? "✓" : s.status === "failed" ? "✕" : "–"}
                        </HandoffBadge>
                      </span>
                    ))}
                  </div>
                </td>
                <td className="text-[12px] text-ink-3 whitespace-nowrap">
                  {e.status === "active" && e.nextRunAt ? `Step ${e.nextStepOrder} · ${formatDate(e.nextRunAt, "short")}` : "—"}
                </td>
                <td className="text-right">
                  {e.status === "active" ? (
                    <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => stopEnrollmentAction({ enrollmentId: e.id }))}>
                      Stop
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-ink-3">Hover a message badge for why it was or wasn&apos;t sent.</p>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lead card panel
// ---------------------------------------------------------------------------
export function LeadNurturePanel({
  contactRoleId,
  leadName,
  enrollments,
  sequences,
  optedOutAt,
  optOutSource,
}: {
  contactRoleId: string;
  leadName: string;
  enrollments: EnrollmentRow[];
  sequences: Array<{ id: string; name: string; isActive: boolean }>;
  optedOutAt: string | null;
  optOutSource: string | null;
}) {
  const { pending, error, notice, setNotice, run } = useRun();
  const running = new Set(enrollments.filter((e) => e.status === "active").map((e) => e.sequenceId));
  const options = sequences.filter((s) => !running.has(s.id));
  const [seq, setSeq] = useState(options[0]?.id ?? "");
  const SOURCE: Record<string, string> = { email_link: "via email link", whatsapp_stop: "replied STOP on WhatsApp", manual: "marked by the team" };
  return (
    <div className="rounded-md border border-line-soft bg-surface p-4 flex flex-col gap-3">
      <span className="text-label">Follow-up sequence</span>
      {optedOutAt ? (
        <div className="text-[12px] text-ink-2 leading-snug">
          <HandoffBadge tone="danger">Unsubscribed</HandoffBadge>
          <div className="mt-1.5">
            {firstNameOf(leadName)} unsubscribed {formatDate(optedOutAt, "short")} {SOURCE[optOutSource ?? ""] ?? ""}. No automatic messages are sent.
          </div>
          <button
            type="button"
            className="text-[11px] text-ink-3 underline underline-offset-2 mt-1.5"
            disabled={pending}
            onClick={async () => (await askConfirm("Send messages to this buyer again? Only do this if the buyer asked for it.", "Subscribe again")) && run(() => setLeadOptOutAction({ contactRoleId, optedOut: false }))}
          >
            Re-subscribe (buyer asked)
          </button>
        </div>
      ) : (
        <>
          {enrollments.filter((e) => e.status === "active").map((e) => (
            <div key={e.id} className="text-[12px] text-ink-2 flex items-center justify-between gap-2">
              <span className="truncate">
                <Link href={`/development-os/sales/nurture/${e.sequenceId}`} className="underline-offset-2 hover:underline">{e.sequenceName}</Link>
                {e.nextRunAt ? <span className="text-ink-3"> · step {e.nextStepOrder} {formatDate(e.nextRunAt, "short")}</span> : null}
              </span>
              <button type="button" className="text-[11px] text-ink-3 hover:text-danger" disabled={pending} onClick={() => run(() => stopEnrollmentAction({ enrollmentId: e.id }))}>
                Stop
              </button>
            </div>
          ))}
          {options.length ? (
            <div className="flex items-center gap-2">
              <select className={`${selectCls} flex-1 min-w-0`} value={seq} onChange={(e) => setSeq(e.target.value)}>
                {options.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}{s.isActive ? "" : " (off)"}</option>
                ))}
              </select>
              <Button
                size="sm"
                variant="secondary"
                disabled={pending || !seq}
                onClick={() => run(() => enrollLeadsAction({ sequenceId: seq, contactRoleIds: [contactRoleId] }), () => setNotice("Added"))}
              >
                Start
              </Button>
            </div>
          ) : sequences.length === 0 ? (
            <Link href="/development-os/sales/nurture" className="text-[12px] text-ink underline underline-offset-2">Create a follow-up sequence</Link>
          ) : null}
          {enrollments.some((e) => e.status !== "active") ? (
            <div className="text-[11px] text-ink-3">
              Past: {enrollments.filter((e) => e.status !== "active").map((e) => `${e.sequenceName} (${e.status === "completed" ? "finished" : (STOP_REASON_LABEL[e.stopReason ?? ""] ?? "stopped").toLowerCase()})`).join(", ")}
            </div>
          ) : null}
          <button
            type="button"
            className="text-[11px] text-ink-3 hover:text-danger self-start"
            disabled={pending}
            onClick={async () => (await askConfirm("Mark as unsubscribed? All automatic follow-ups to this buyer stop.", "Mark as unsubscribed", { danger: true })) && run(() => setLeadOptOutAction({ contactRoleId, optedOut: true }))}
          >
            Buyer asked not to be contacted
          </button>
        </>
      )}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {notice ? <p className="text-[12px] text-ink-2">{notice}</p> : null}
    </div>
  );
}

"use client";

import { askConfirm } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, selectCls, inputCls, textareaCls } from "@/components/admin/form-shell";
import {
  LANG_LABEL,
  UPDATE_LANGS,
  canApprove,
  canEdit,
  canSend,
  type UpdateLang,
  type UpdateStatus,
  type UpdateText,
} from "@/lib/development/investor-updates/update-pure";
import {
  approveUpdateAction,
  createUpdateAction,
  deleteDraftAction,
  polishWithAiAction,
  rebuildDraftAction,
  saveUpdateAction,
  sendUpdateAction,
  type SendSummary,
} from "@/lib/development/server/investor-updates/update-actions";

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

export function NewUpdateForm({ projects, defaultYear, defaultQuarter }: { projects: { id: string; name: string }[]; defaultYear: number; defaultQuarter: number }) {
  const { pending, error, run, router } = useRun();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [year, setYear] = useState(String(defaultYear));
  const [quarter, setQuarter] = useState(String(defaultQuarter));
  if (projects.length === 0) return <div className="card p-4 text-[13px] text-ink-3">Create a project first — updates are written per project.</div>;
  return (
    <div className="card p-4">
      <div className="grid gap-3 sm:grid-cols-4 items-end">
        <Field label="Project">
          <select className={selectCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Year">
          <input className={inputCls} type="number" min={2000} max={2100} value={year} onChange={(e) => setYear(e.target.value)} />
        </Field>
        <Field label="Quarter">
          <select className={selectCls} value={quarter} onChange={(e) => setQuarter(e.target.value)}>
            {[1, 2, 3, 4].map((q) => (
              <option key={q} value={q}>Q{q}</option>
            ))}
          </select>
        </Field>
        <Button
          disabled={pending || !projectId}
          onClick={() => run(() => createUpdateAction({ projectId, year: Number(year), quarter: Number(quarter) }), (r) => router.push(`/development-os/investor-updates/${(r as unknown as { id: string }).id}`))}
        >
          Build draft from project data
        </Button>
      </div>
      <p className="mt-2 text-[12px] text-ink-3">The draft is filled only from numbers this app already holds for the project and quarter. You review, edit and approve it before anything is sent.</p>
      {error ? <p className="mt-2 text-[13px] text-danger">{error}</p> : null}
    </div>
  );
}

export function UpdateEditor({
  id,
  status,
  initial,
  aiConfigured,
  recipientCount,
  recipientsWithoutEmail,
  draftLabel,
}: {
  id: string;
  status: UpdateStatus;
  initial: Record<UpdateLang, UpdateText>;
  aiConfigured: boolean;
  recipientCount: number;
  recipientsWithoutEmail: number;
  draftLabel: string;
}) {
  const { pending, error, notice, setNotice, run, router } = useRun();
  const [lang, setLang] = useState<UpdateLang>("en");
  const [bodies, setBodies] = useState(initial);
  const editable = canEdit(status);
  const dirty = UPDATE_LANGS.some((l) => bodies[l].title !== initial[l].title || bodies[l].body !== initial[l].body);
  const set = (patch: Partial<UpdateText>) => setBodies((b) => ({ ...b, [lang]: { ...b[lang], ...patch } }));

  const summaryText = (s: SendSummary) =>
    `Delivered to ${s.recipients} investor(s) in the portal. Email: ${s.emailSent} sent, ${s.emailDryRun} not sent (email is in test mode / not configured), ${s.emailFailed} failed, ${s.noEmail} without an email address.`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {UPDATE_LANGS.map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            className={`rounded-md border px-3 py-1.5 text-[13px] ${lang === l ? "border-accent bg-accent text-white" : "border-line-soft text-ink-2"}`}
          >
            {LANG_LABEL[l]}
          </button>
        ))}
        <span className="ml-auto text-[12px] text-ink-3">{draftLabel}</span>
      </div>

      <Field label="Title">
        <input className={inputCls} value={bodies[lang].title} disabled={!editable} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <Field label="Message">
        <textarea className={textareaCls} rows={24} value={bodies[lang].body} disabled={!editable} onChange={(e) => set({ body: e.target.value })} />
      </Field>

      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
      {notice ? <p className="text-[13px] text-ok">{notice}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        {editable ? (
          <>
            <Button disabled={pending || !dirty} onClick={() => run(() => saveUpdateAction({ id, bodies }), () => setNotice("Saved. Any earlier approval was cleared."))}>
              Save changes
            </Button>
            <Button
              variant="secondary"
              disabled={pending || dirty}
              title={dirty ? "Save your edits first" : undefined}
              onClick={async () => {
                if ((await askConfirm("Rebuild from the latest project data? This replaces ALL three language texts, including your edits.", "Rebuild", { danger: true }))) {
                  run(() => rebuildDraftAction({ id }), () => router.refresh());
                }
              }}
            >
              Rebuild from data
            </Button>
            <Button
              variant="secondary"
              disabled={pending || dirty || !aiConfigured}
              title={aiConfigured ? "Rewrites the current language; every number is checked against the data" : "AI is not configured"}
              onClick={() => run(() => polishWithAiAction({ id, lang }), (r) => setNotice((r as unknown as { note: string }).note))}
            >
              Polish with AI
            </Button>
            {!aiConfigured ? <span className="text-[12px] text-ink-3">AI is not configured — template text only.</span> : null}
          </>
        ) : null}
        <span className="mx-1 hidden h-5 border-l border-line-soft sm:block" />
        {canApprove(status) ? (
          <Button
            disabled={pending || dirty}
            title={dirty ? "Save your edits first" : undefined}
            onClick={async () => {
              if ((await askConfirm("Approve this text? Approval records you as the approver. Editing later clears it.", "Approve"))) run(() => approveUpdateAction({ id }), () => setNotice("Approved."));
            }}
          >
            Approve
          </Button>
        ) : null}
        {canSend(status) ? (
          <Button
            disabled={pending}
            onClick={async () => {
              if (
                (await askConfirm(`Send this update to ${recipientCount} investor(s) with a commitment in this project? ` +
                    `It becomes visible in their portal and is emailed to those with an address (${recipientsWithoutEmail} have none). This can't be undone.`, "Send to investors"))
              ) {
                run(() => sendUpdateAction({ id }), (r) => setNotice(summaryText((r as unknown as { summary: SendSummary }).summary)));
              }
            }}
          >
            Send to investors
          </Button>
        ) : null}
        {status !== "sent" ? (
          <Button
            variant="secondary"
            disabled={pending}
            onClick={async () => {
              if ((await askConfirm("Delete this draft?", "Delete draft", { danger: true }))) run(() => deleteDraftAction({ id }), () => router.push("/development-os/investor-updates"));
            }}
          >
            Delete draft
          </Button>
        ) : null}
      </div>
    </div>
  );
}

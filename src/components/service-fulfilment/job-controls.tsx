"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Field, inputCls, selectCls } from "@/components/admin/form-shell";
import { ActButton } from "@/components/direct-booking/act-button";
import { MoneyInput } from "@/components/finance/money-input";
import { EntityModal } from "@/components/forms/entity-modal";
import {
  assignFulfilmentStaffAction,
  assignFulfilmentVendorAction,
  cancelFulfilmentAction,
  completeFulfilmentAction,
  failFulfilmentAction,
  requestGuestConfirmationAction,
  transitionFulfilmentStatusAction,
  updateFulfilmentEtaAction,
  updateFulfilmentScheduleAction,
} from "@/features/service-fulfilment/actions";
import { SERVICE_FULFILMENT_TRANSITIONS, type FulfilmentStatus } from "@/features/service-fulfilment/status-pure";

export interface JobNow {
  id: string;
  status: FulfilmentStatus;
  currency: string;
  /** Times as the fields need them: Bali time, no zone. */
  planned: string;
  arrives: string;
  guestPriceMinor: bigint | null;
  internalCostMinor: bigint | null;
  vendorQuoteMinor: bigint | null;
  vendorId: string | null;
  assignedTo: string | null;
  guestAsked: boolean;
  hasGuestPage: boolean;
  sumsOpen: boolean;
}
export interface SupplierChoice {
  id: string;
  name: string;
  currency: string;
}
export interface PersonChoice {
  id: string;
  name: string;
}

type Win = "supplier" | "person" | "time" | "arrival" | "done";
type Result = { ok: boolean; error?: string };

export function JobControls({ job, suppliers, team }: { job: JobNow; suppliers: SupplierChoice[]; team: PersonChoice[] }) {
  const [win, setWin] = React.useState<Win | null>(null);
  const close = React.useCallback(() => setWin(null), []);
  const can = (to: FulfilmentStatus) => SERVICE_FULFILMENT_TRANSITIONS[job.status].includes(to);
  const s = job.status;
  const giving = s === "new" || s === "triage";
  const refused = s === "failed";
  const go = (to: FulfilmentStatus, label: string) => <ActButton key={to} action={transitionFulfilmentStatusAction} values={{ id: job.id, to }} label={label} />;
  const open = (w: Win, label: string, first = false) => (
    <button key={w} type="button" className={`btn ${first ? "btn-accent" : "btn-secondary"}`} onClick={() => setWin(w)}>
      {label}
    </button>
  );

  // The first one is the next step, drawn in colour.
  const steps: React.ReactNode[] = [];
  if (giving && !job.assignedTo) steps.push(open("supplier", "Give to a supplier", true), open("person", "Give to a colleague"));
  if (s === "awaiting_vendor") steps.push(go("vendor_confirmed", "The supplier agreed"));
  if (s === "scheduled") steps.push(go("in_progress", "Work started"));
  if (can("completed")) steps.push(open("done", "It is done", steps.length === 0));
  if (can("scheduled")) steps.push(open("time", "Plan the time", steps.length === 0));
  if (giving && job.assignedTo) steps.push(open("person", "Another colleague"), open("supplier", "Give to a supplier"));
  if (s === "awaiting_vendor" || refused) steps.push(open("supplier", "Another supplier", steps.length === 0));
  if (s === "scheduled") steps.push(open("time", "Change the time"), open("arrival", "Arrival time"));
  if (s === "vendor_confirmed" && job.hasGuestPage && !job.guestAsked)
    steps.push(<ActButton key="ask" action={requestGuestConfirmationAction} values={{ id: job.id }} label="Ask the guest" confirm={{ text: "Ask the guest to agree on their stay page?" }} />);
  if (can("no_show")) steps.push(<ActButton key="no" action={transitionFulfilmentStatusAction} values={{ id: job.id, to: "no_show" }} label="Guest did not come" confirm={{ text: "Mark that the guest did not come? The job is closed.", danger: true }} />);
  // A planned job is cancelled; "not done" is for work that has begun or a supplier who refused.
  if (can("failed") && s !== "scheduled")
    steps.push(<ActButton key="fail" action={failFulfilmentAction} values={{ id: job.id }} label={s === "awaiting_vendor" ? "The supplier refused" : "It was not done"} ask={{ text: "What happened?", name: "reason", label: "For the history", min: 0, danger: true }} />);
  if (can("cancelled")) steps.push(<ActButton key="cancel" action={cancelFulfilmentAction} values={{ id: job.id }} label="Cancel" ask={{ text: "Cancel this job? The guest is told.", name: "reason", label: "Why", min: 0, danger: true }} />);
  if (s === "completed" && job.sumsOpen) steps.push(open("done", job.internalCostMinor === null ? "Add the sums" : "Change the sums", true));

  if (steps.length === 0) return null;
  return (
    <>
      <div className="acts">{steps}</div>
      {win === "supplier" && <SupplierWindow job={job} suppliers={suppliers} onClose={close} />}
      {win === "person" && <PersonWindow job={job} team={team} onClose={close} />}
      {(win === "time" || win === "arrival") && <TimeWindow job={job} arrival={win === "arrival"} onClose={close} />}
      {win === "done" && <DoneWindow job={job} onClose={close} />}
    </>
  );
}

/** A window with one form: runs the step, shows the problem, closes when it worked. */
function StepWindow({ title, text, button, run, onClose, children }: { title: string; text?: string; button: string; run: (form: FormData) => Promise<Result>; onClose: () => void; children: React.ReactNode }) {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const [problem, setProblem] = React.useState<string | null>(null);
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setProblem(null);
    start(async () => {
      const res = await run(form).catch(() => null);
      if (!res?.ok) return setProblem(res?.error ?? "That did not work. Reload the page and try again.");
      onClose();
      router.refresh();
    });
  };
  return (
    <EntityModal open onClose={onClose} title={title} description={text} size="md">
      <form onSubmit={submit} className="pop-form">
        {children}
        {problem && (
          <div className="pop-problem" role="alert">
            {problem}
          </div>
        )}
        <div className="pop-foot">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            Back
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : button}
          </button>
        </div>
      </form>
    </EntityModal>
  );
}

function SupplierWindow({ job, suppliers, onClose }: { job: JobNow; suppliers: SupplierChoice[]; onClose: () => void }) {
  if (suppliers.length === 0) {
    return (
      <EntityModal open onClose={onClose} title="No suppliers yet" size="md">
        <div className="pop-form">
          <p>Add the driver, the chef or the laundry first, then give them this job.</p>
          <div className="pop-foot">
            <Link href="/dashboard/service-fulfilment/vendors/new" className="btn btn-primary">
              New supplier
            </Link>
          </div>
        </div>
      </EntityModal>
    );
  }
  return (
    <StepWindow
      title="Give to a supplier"
      text="The job then waits for their answer. Send them the link from this page or call them."
      button="Give the job"
      onClose={onClose}
      run={(form) => {
        form.set("id", job.id);
        form.set("fulfilmentType", "vendor");
        return assignFulfilmentVendorAction(null, form);
      }}
    >
      <Field label="Supplier" required>
        <select name="vendorId" required defaultValue={job.vendorId ?? ""} className={selectCls}>
          <option value="" disabled>
            Choose
          </option>
          {suppliers.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </Field>
      <MoneyInput label="Their price" name="vendorQuoteMinor" currency={job.currency} defaultValue={job.vendorQuoteMinor} hint="Leave empty if it is not agreed yet" />
    </StepWindow>
  );
}

function PersonWindow({ job, team, onClose }: { job: JobNow; team: PersonChoice[]; onClose: () => void }) {
  return (
    <StepWindow
      title="Give to a colleague"
      button="Give the job"
      onClose={onClose}
      run={(form) => {
        form.set("id", job.id);
        return assignFulfilmentStaffAction(null, form);
      }}
    >
      <Field label="Who does it" required>
        <select name="appUserId" required defaultValue={job.assignedTo ?? ""} className={selectCls}>
          <option value="" disabled>
            Choose
          </option>
          {team.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
    </StepWindow>
  );
}

function TimeWindow({ job, arrival, onClose }: { job: JobNow; arrival: boolean; onClose: () => void }) {
  return (
    <StepWindow
      title={arrival ? "When they arrive" : "Plan the time"}
      text={arrival ? "For a late car or an early chef. The guest sees it." : "The guest sees this time."}
      button="Save the time"
      onClose={onClose}
      run={async (form) => {
        // The field has no zone, and everybody here reads it as Bali time.
        const at = `${form.get("at")}:00+08:00`;
        const send = new FormData();
        send.set("id", job.id);
        if (arrival) {
          send.set("etaAt", at);
          return updateFulfilmentEtaAction(null, send);
        }
        send.set("scheduledFor", at);
        const saved = await updateFulfilmentScheduleAction(null, send);
        if (!saved.ok || job.status === "scheduled") return saved;
        const move = new FormData();
        move.set("id", job.id);
        move.set("to", "scheduled");
        return transitionFulfilmentStatusAction(null, move);
      }}
    >
      <Field label="Day and time in Bali" required>
        <input type="datetime-local" name="at" required defaultValue={arrival ? job.arrives || job.planned : job.planned} className={inputCls} />
      </Field>
    </StepWindow>
  );
}

function DoneWindow({ job, onClose }: { job: JobNow; onClose: () => void }) {
  const later = job.status === "completed";
  return (
    <StepWindow
      title={later ? "The sums of this job" : "The job is done"}
      text={later ? "They go into the accounts after you add them." : "Check the sums now. The guest can rate the service after this."}
      button={later ? "Save the sums" : "It is done"}
      onClose={onClose}
      run={(form) => {
        form.set("id", job.id);
        return completeFulfilmentAction(null, form);
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5">
        <MoneyInput label="The guest pays" name="guestPriceMinor" currency={job.currency} defaultValue={job.guestPriceMinor} />
        <MoneyInput label="It costs us" name="internalCostMinor" currency={job.currency} defaultValue={job.internalCostMinor ?? job.vendorQuoteMinor} hint="Guests never see it" />
      </div>
    </StepWindow>
  );
}

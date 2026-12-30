"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { postSheetAction, reopenRunAction, saveBenefitsAction, saveHolidayDateAction, savePayEditsAction } from "@/features/payroll/sheet-actions";
import type { ActionResult } from "@/features/projects/actions";

export type SheetRefProps = { kind: "salary"; month: string } | { kind: "thr"; holiday: string };

const RefFields = ({ sheet }: { sheet: SheetRefProps }) => (
  <>
    <input type="hidden" name="kind" value={sheet.kind} />
    {sheet.kind === "salary" ? <input type="hidden" name="month" value={sheet.month} /> : <input type="hidden" name="holiday" value={sheet.holiday} />}
  </>
);

function Said({ state, ok }: { state: ActionResult | null; ok?: string }) {
  if (!state) return null;
  if (!state.ok) return <span role="alert" className="text-danger">{state.error}</span>;
  return ok ? <span role="status" className="text-ok">{ok}</span> : null;
}

/** Opens the pay sheet of the chosen month. */
export function OpenMonth({ month: first, label }: { month: string; label: string }) {
  const router = useRouter();
  const [month, setMonth] = useState(first);
  return (
    <form
      className="pay-run"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(`/dashboard/payroll/month/${month}`);
      }}
    >
      <label>
        <span className="sr-only">Month to pay</span>
        <input type="month" required value={month} onChange={(e) => setMonth(e.target.value)} className="input" />
      </label>
      <button className="btn btn-primary">{label}</button>
    </form>
  );
}

export interface PayCell {
  name: string;
  /** What the system counted, shown in grey. */
  calculated: string;
  /** What was typed by hand, or "". */
  typed: string;
}
export interface PayRow {
  label: string;
  hint?: string;
  adds?: PayCell;
  takes?: PayCell;
}

function Cell({ cell, label, id, readOnly }: { cell?: PayCell; label: string; id: string; readOnly?: boolean }) {
  if (!cell) return <td aria-hidden />;
  if (readOnly) return <td>{cell.typed || cell.calculated}</td>;
  return (
    <td>
      <input name={cell.name} form={id} inputMode="decimal" autoComplete="off" aria-label={label} placeholder={cell.calculated} defaultValue={cell.typed} data-typed={cell.typed ? "" : undefined} />
    </td>
  );
}

/** One person's amounts: grey ones are counted, anything typed takes their place. */
export function PayEditor({ sheet, staffId, rows, note, changed, thr, readOnly }: { sheet: SheetRefProps; staffId: string; rows: PayRow[]; note: string; changed: boolean; thr?: boolean; readOnly?: boolean }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(savePayEditsAction, null);
  const id = `pay-${staffId}`;
  return (
    <div className="pay-edit">
      <table>
        <thead>
          <tr>
            <td />
            <th scope="col">{thr ? "Amount" : "The employer pays"}</th>
            <th scope="col">Taken from pay</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row">
                {r.label}
                {r.hint && <small>{r.hint}</small>}
              </th>
              <Cell cell={r.adds} label={`${r.label}, the employer pays`} id={id} readOnly={readOnly} />
              <Cell cell={r.takes} label={`${r.label}, taken from pay`} id={id} readOnly={readOnly} />
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && <form action={action} id={id}>
        <RefFields sheet={sheet} />
        <input type="hidden" name="staffId" value={staffId} />
        <label>
          <span>Why it was changed</span>
          <input name="note" className="input" maxLength={300} defaultValue={note} placeholder="For example: overtime, unpaid leave" />
        </label>
        <p>Grey figures are calculated. Type over any of them, or clear a field to go back to the calculation.</p>
        <div className="do">
          <button className="btn btn-primary" disabled={pending}>
            {pending ? "Saving…" : "Save amounts"}
          </button>
          {changed && (
            <button className="btn btn-ghost" name="reset" value="1" disabled={pending}>
              Back to calculated
            </button>
          )}
          <Said state={state} ok="Saved." />
        </div>
      </form>}
    </div>
  );
}

export function PostSheet({ sheet, stamp, label }: { sheet: SheetRefProps; stamp: string; label: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(postSheetAction, null);
  return (
    <form action={action} className="pay-post">
      <RefFields sheet={sheet} />
      <input type="hidden" name="stamp" value={stamp} />
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Posting…" : label}
      </button>
      <Said state={state} />
    </form>
  );
}

/** Two steps, because the month leaves Expenses until it is posted again. */
export function ReopenRun({ id }: { id: string }) {
  const [asked, setAsked] = useState(false);
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(reopenRunAction, null);
  if (!asked)
    return (
      <button type="button" className="btn btn-ghost" onClick={() => setAsked(true)}>
        Change amounts
      </button>
    );
  return (
    <form action={action} className="pay-reopen">
      <input type="hidden" name="id" value={id} />
      <p>Its lines leave Expenses until you post it again. Statements already sent to owners do not change.</p>
      <button className="btn btn-primary" disabled={pending}>
        {pending ? "Opening…" : "Open for changes"}
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => setAsked(false)}>
        Leave as is
      </button>
      <Said state={state} />
    </form>
  );
}

export function HolidayDate({ holiday, name, year, date }: { holiday: string; name: string; year: number; date: string | null }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(saveHolidayDateAction, null);
  return (
    <form action={action} className="pay-date">
      <input type="hidden" name="holiday" value={holiday} />
      <label>
        <span className={date ? "sr-only" : undefined}>
          Date of {name} {year}
        </span>
        <input key={date} type="date" name="date" required className="input" defaultValue={date ?? ""} min={`${year}-01-01`} max={`${year}-12-31`} />
      </label>
      <button className="btn btn-ghost" disabled={pending}>
        {pending ? "Saving…" : "Save date"}
      </button>
      <Said state={state} />
    </form>
  );
}

export interface BenefitPerson {
  id: string;
  name: string;
  role: string;
  health: boolean;
  work: boolean;
  pension: boolean;
  ptkp: string;
  holiday: string;
  hired: string;
}

export function BenefitsForm({ people, ptkp, holidays }: { people: BenefitPerson[]; ptkp: { value: string; label: string }[]; holidays: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(saveBenefitsAction, null);
  const [rows, setRows] = useState(people);
  const set = (id: string, change: Partial<BenefitPerson>) => setRows((all) => all.map((p) => (p.id === id ? { ...p, ...change } : p)));
  const everyone = (change: Partial<BenefitPerson>) => setRows((all) => all.map((p) => ({ ...p, ...change })));
  const box = (p: BenefitPerson, key: "health" | "work" | "pension", label: string) => (
    <label key={key}>
      <input type="checkbox" name={`${key}.${p.id}`} value="1" checked={p[key]} onChange={(e) => set(p.id, { [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <form action={action} className="benefits">
      <div className="all">
        <button type="button" className="btn btn-ghost" onClick={() => everyone({ health: true, work: true, pension: true })}>
          BPJS for everyone
        </button>
        <label>
          <span>THR for everyone who has no holiday yet</span>
          <select className="select" value="" onChange={(e) => setRows((all) => all.map((p) => (p.holiday ? p : { ...p, holiday: e.target.value })))}>
            <option value="">Choose a holiday</option>
            {holidays.map((h) => (
              <option key={h.value} value={h.value}>
                {h.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ul>
        {rows.map((p) => (
          <li key={p.id}>
            <input type="hidden" name="id" value={p.id} />
            <div className="who">
              <b>{p.name}</b>
              <small>{p.role}</small>
            </div>
            <fieldset>
              <legend>BPJS</legend>
              {box(p, "health", "Health")}
              {box(p, "work", "Work, old age")}
              {box(p, "pension", "Pension")}
            </fieldset>
            <label className="f">
              <span>Income tax status</span>
              <select className="select" name={`ptkp.${p.id}`} value={p.ptkp} onChange={(e) => set(p.id, { ptkp: e.target.value })}>
                <option value="">Do not count tax</option>
                {ptkp.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="f">
              <span>THR is paid for</span>
              <select className="select" name={`holiday.${p.id}`} value={p.holiday} onChange={(e) => set(p.id, { holiday: e.target.value })}>
                <option value="">Not chosen</option>
                {holidays.map((h) => (
                  <option key={h.value} value={h.value}>
                    {h.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="f">
              <span>Works since</span>
              <input className="input" type="date" name={`hired.${p.id}`} value={p.hired} onChange={(e) => set(p.id, { hired: e.target.value })} />
            </label>
          </li>
        ))}
      </ul>
      <div className="do">
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
        <Said state={state} ok="Saved. The next month and THR use this." />
      </div>
    </form>
  );
}

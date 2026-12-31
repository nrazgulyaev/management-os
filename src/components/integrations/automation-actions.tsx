"use client";

import { ActButton, Choice, FormButton, Row } from "@/components/finance/finance-form";
import {
  removeTaskRuleAction,
  runBookingAutomationForUpcomingBookingsAction,
  saveTaskRuleAction,
  seedDefaultBookingAutomationRulesAction,
  setBookingAutomationRuleStatusAction,
} from "@/features/booking-automation/actions";
import { offsetMinutes, TASK_KINDS, type TaskKind, type TaskRuleForm } from "@/features/booking-automation/schema";
import { clockAfter } from "./words";

export interface RuleOptions {
  projects: Array<{ id: string; name: string }>;
  villas: Array<{ id: string; name: string }>;
  staff: Array<{ id: string; name: string }>;
  checklists: Array<{ key: string; name: string }>;
  /** The company's usual hours, for the example under the form. */
  times: { checkIn: string; checkOut: string };
}

const NEW_RULE: TaskRuleForm = { name: "", kind: "inspection", anchor: "check-in", side: "before", amount: "3", unit: "hours", priority: "normal", place: "", checklistKey: "", assignedTo: "" };

function example(v: TaskRuleForm, times: RuleOptions["times"]): string | null {
  if (!/^\d{1,5}$/.test(v.amount.trim())) return null;
  const clock = v.anchor === "check-in" ? times.checkIn : times.checkOut;
  return `For example: ${v.anchor} at ${clock}, the task is due ${clockAfter(clock, offsetMinutes({ side: v.side, unit: v.unit, amount: Number(v.amount) }))}.`;
}

export function RuleFormButton({ options, value }: { options: RuleOptions; value?: TaskRuleForm }) {
  return (
    <FormButton
      label={value ? "Change" : "New rule"}
      className={value ? "btn btn-sm" : "btn btn-primary"}
      title={value ? "Change the rule" : "New rule"}
      description={value ? "The change works for new tasks. Tasks that are already made stay as they are." : "The task is made by itself for every booking that fits."}
      submit={value ? "Save" : "Add the rule"}
      initial={value ?? NEW_RULE}
      save={saveTaskRuleAction}
    >
      {(v, set) => {
        const cleaning = v.kind === "housekeeping";
        return (
          <>
            <Row label="What has to be done" hint="The villa and the date are added to the name by themselves." wide>
              <input value={v.name} onChange={(e) => set({ name: e.target.value })} required minLength={2} maxLength={120} placeholder="Put drinking water and fruit in the villa" />
            </Row>
            <Row label="Kind of work">
              <select value={v.kind} onChange={(e) => set({ kind: e.target.value as TaskKind })}>
                {(Object.keys(TASK_KINDS) as TaskKind[]).map((k) => (
                  <option key={k} value={k}>
                    {TASK_KINDS[k]}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Villas">
              <select value={v.place} onChange={(e) => set({ place: e.target.value })}>
                <option value="">All villas</option>
                {options.projects.length > 0 && (
                  <optgroup label="All villas of a project">
                    {options.projects.map((p) => (
                      <option key={p.id} value={`p:${p.id}`}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="One villa">
                  {options.villas.map((x) => (
                    <option key={x.id} value={`v:${x.id}`}>
                      {x.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </Row>
            <Choice label="Count from" name="anchor" value={v.anchor} options={{ "check-in": "Guest's check-in", "check-out": "Guest's check-out" }} onChange={(anchor) => set({ anchor })} />
            <Choice label="Before or after it" name="side" value={v.side} options={{ before: "Before", after: "After" }} onChange={(side) => set({ side })} />
            <Row label="How long" hint="0 means exactly at that time.">
              <input value={v.amount} onChange={(e) => set({ amount: e.target.value })} inputMode="numeric" required maxLength={5} />
            </Row>
            <Row label="Counted in">
              <select value={v.unit} onChange={(e) => set({ unit: e.target.value as TaskRuleForm["unit"] })}>
                <option value="minutes">Minutes</option>
                <option value="hours">Hours</option>
                <option value="days">Days</option>
              </select>
            </Row>
            <p className="rule-example" aria-live="polite">
              {example(v, options.times)}
              {cleaning && " On the day itself the cleaning schedule sets the exact hour. One check-out gets one cleaning, even if two rules fit."}
            </p>
            <Row label="Who does it" hint={cleaning ? "Without a name, the schedule gives it to a cleaner who is free." : "Without a name, the task waits until somebody gives it out."}>
              <select value={v.assignedTo} onChange={(e) => set({ assignedTo: e.target.value })}>
                <option value="">Nobody in advance</option>
                {options.staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Priority">
              <select value={v.priority} onChange={(e) => set({ priority: e.target.value as TaskRuleForm["priority"] })}>
                <option value="low">Can wait</option>
                <option value="normal">Usual</option>
                <option value="high">Important</option>
                <option value="urgent">Urgent</option>
              </select>
            </Row>
            <Row label="Checklist" hint="Checklists are made under Operations, Checklists." wide>
              <select value={v.checklistKey} onChange={(e) => set({ checklistKey: e.target.value })}>
                <option value="">{cleaning ? "The usual cleaning checklist" : "No checklist"}</option>
                {value?.checklistKey && !options.checklists.some((c) => c.key === value.checklistKey) && <option value={value.checklistKey}>The one it has now</option>}
                {options.checklists.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Row>
          </>
        );
      }}
    </FormButton>
  );
}

/** Pause or resume, and remove. `cleaning`: the rule that plans the cleanings after check-out. */
export function RuleButtons({ id, name, on, cleaning }: { id: string; name: string; on: boolean; cleaning: boolean }) {
  const without = cleaning ? " New bookings will then have no cleaning after the check-out from this rule." : "";
  return (
    <>
      <ActButton
        label={on ? "Pause" : "Switch on"}
        sure={on && cleaning ? `Pause “${name}”?${without}` : undefined}
        act={async () => {
          const data = new FormData();
          data.set("id", id);
          data.set("on", String(!on));
          const res = await setBookingAutomationRuleStatusAction(null, data);
          return res.ok ? { ok: true } : { ok: false, error: res.error };
        }}
      />
      <ActButton label="Remove" sure={`Remove “${name}”? Tasks that are already made stay.${without}`} act={() => removeTaskRuleAction(id)} />
    </>
  );
}

export function RunAutomationButton() {
  return (
    <ActButton
      label="Make tasks for bookings already here"
      busyLabel="Making tasks…"
      done="Done. New tasks, if any, are in the list below."
      className="btn"
      act={async () => {
        const res = await runBookingAutomationForUpcomingBookingsAction(null, new FormData());
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}

export function SeedDefaultRulesButton() {
  return (
    <ActButton
      label="Turn on the usual rules"
      busyLabel="Turning on…"
      className="btn btn-primary"
      act={async () => {
        const res = await seedDefaultBookingAutomationRulesAction(null, new FormData());
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}

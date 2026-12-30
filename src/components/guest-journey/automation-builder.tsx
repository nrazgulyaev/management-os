"use client";

import * as React from "react";
import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveAutomationAction } from "@/features/guest-journey/automation-actions";
import {
  AUTOMATION_EVENTS,
  EVENT_LABEL,
  isDatedEvent,
  PLACEHOLDERS,
  type ActionConfig,
  type ActionType,
  type AutomationEvent,
  type Conditions,
  type Delay,
} from "@/features/guest-journey/rules-pure";

export interface BuilderOptions {
  villas: Array<{ id: string; name: string }>;
  channels: Array<{ key: string; name: string }>;
  languages: string[];
  templates: Array<{ id: string; name: string }>;
  staff: Array<{ id: string; name: string }>;
}

export interface BuilderValue {
  id: string;
  name: string;
  event: AutomationEvent;
  delay: Delay;
  conditions: Conditions;
  action: ActionType;
  config: ActionConfig;
}

function startDelay(d: Delay | undefined) {
  if (!d) return { mode: "offset", direction: "after", value: 0, unit: "hours", time: "10:00" };
  if (d.kind === "clock") return { mode: "clock", direction: d.days < 0 ? "before" : "after", value: Math.abs(d.days), unit: "days", time: d.time };
  const m = Math.abs(d.minutes);
  const [value, unit] = m && m % 1440 === 0 ? [m / 1440, "days"] : m % 60 === 0 ? [m / 60, "hours"] : [m, "minutes"];
  return { mode: "offset", direction: d.minutes < 0 ? "before" : "after", value, unit, time: "10:00" };
}

function Label({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-ink-3 min-w-0">
      {text}
      {children}
    </label>
  );
}

function Checks({ legend, name, items, chosen }: { legend: string; name: string; items: Array<{ value: string; label: string }>; chosen?: string[] }) {
  if (items.length === 0) return null;
  return (
    <fieldset className="min-w-0">
      <legend className="text-xs text-ink-3 mb-1">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 max-h-64 overflow-y-auto">
        {items.map((i) => (
          <label key={i.value} className="flex items-center gap-2 min-h-11 text-sm">
            <input type="checkbox" name={name} value={i.value} defaultChecked={chosen?.includes(i.value)} />
            {i.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function AutomationBuilder({ options, value }: { options: BuilderOptions; value?: BuilderValue }) {
  const router = useRouter();
  const [state, dispatch, pending] = useActionState(saveAutomationAction, null);
  const d = startDelay(value?.delay);
  const [event, setEvent] = React.useState<AutomationEvent>(value?.event ?? "booking_created");
  const [mode, setMode] = React.useState(d.mode);
  const [action, setAction] = React.useState<ActionType>(value?.action ?? "send_message");
  const [template, setTemplate] = React.useState(value?.config.templateId ?? "");

  React.useEffect(() => {
    if (state?.ok && state.redirectTo) {
      router.push(state.redirectTo);
      router.refresh();
    }
  }, [state, router]);

  return (
    <form
      className="sheet-form recipe"
      // Submitting by hand keeps what was typed when the answer is an error.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        React.startTransition(() => dispatch(data));
      }}
    >
      {value && <input type="hidden" name="id" value={value.id} />}
      <div className="work-card">
        <Label text="Name">
          <Input name="name" required maxLength={120} defaultValue={value?.name} />
        </Label>
        <Label text="When this happens">
          <Select name="event" value={event} onChange={(e) => setEvent(e.target.value as AutomationEvent)}>
            {AUTOMATION_EVENTS.map((e) => (
              <option key={e} value={e}>
                {EVENT_LABEL[e]}
              </option>
            ))}
          </Select>
        </Label>
      </div>

      <div className="work-card">
        <h2>Wait</h2>
        <Label text="How to time it">
          <Select name="delayMode" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="offset">So long before or after</option>
            <option value="clock">At a time of day</option>
          </Select>
        </Label>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Label text={mode === "clock" ? "Days" : "How long, 0 means right away"}>
            <Input name="value" type="number" min={0} defaultValue={d.value} />
          </Label>
          {mode === "offset" && (
            <Label text="Unit">
              <Select name="unit" defaultValue={d.unit}>
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
                <option value="days">days</option>
              </Select>
            </Label>
          )}
          <Label text="Before or after">
            <Select key={String(isDatedEvent(event))} name="direction" defaultValue={isDatedEvent(event) ? d.direction : "after"}>
              {isDatedEvent(event) && <option value="before">before</option>}
              <option value="after">after</option>
            </Select>
          </Label>
          {mode === "clock" && (
            <Label text="Bali time">
              <Input name="time" type="time" defaultValue={d.time} />
            </Label>
          )}
        </div>
        <p className="case-none">Check-in and check-out use the villa&apos;s times, then your turnover policy, then 14:00 and 11:00.</p>
      </div>

      <div className="work-card">
        <h2>Only for these bookings</h2>
        <p className="case-none">Leave it empty for every booking.</p>
        <Checks legend="Villas" name="villaIds" chosen={value?.conditions.villaIds} items={options.villas.map((v) => ({ value: v.id, label: v.name }))} />
        <Checks legend="Booked through" name="channels" chosen={value?.conditions.channels} items={options.channels.map((c) => ({ value: c.key, label: c.name }))} />
        <Checks legend="Guest's language" name="languages" chosen={value?.conditions.languages} items={options.languages.map((l) => ({ value: l, label: l }))} />
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Label text="Nights, at least">
            <Input name="minNights" type="number" min={1} defaultValue={value?.conditions.minNights} />
          </Label>
          <Label text="Nights, at most">
            <Input name="maxNights" type="number" min={1} defaultValue={value?.conditions.maxNights} />
          </Label>
          <Label text="Guest">
            <Select name="guest" defaultValue={value?.conditions.guest ?? "any"}>
              <option value="any">any guest</option>
              <option value="new">first stay</option>
              <option value="returning">returning</option>
              <option value="vip">VIP</option>
            </Select>
          </Label>
        </div>
      </div>

      <div className="work-card">
        <Label text="Then">
          <Select name="action" value={action} onChange={(e) => setAction(e.target.value as ActionType)}>
            <option value="send_message">Send the guest a message</option>
            <option value="create_task">Create a task</option>
            <option value="notify_team">Tell the team</option>
          </Select>
        </Label>
        {action === "send_message" && (
          <>
            {options.templates.length > 0 && (
              <Label text="Saved template">
                <Select name="templateId" value={template} onChange={(e) => setTemplate(e.target.value)}>
                  <option value="">Write the text here</option>
                  {options.templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Label>
            )}
            {!template && (
              <Label text="Message">
                <Textarea name="text" rows={5} maxLength={2000} defaultValue={value?.config.text} />
              </Label>
            )}
            <Label text="Does it ask for a time?">
              <Select name="asks" defaultValue={value?.config.asks ?? ""}>
                <option value="">No</option>
                <option value="arrival">Yes, when the guest arrives</option>
                <option value="departure">Yes, when the guest leaves</option>
              </Select>
            </Label>
            <p className="case-none">
              A question about a time goes out in the guest&apos;s language, is skipped when the time is known, and the answer appears next to the booking.
            </p>
            <p className="case-none">Sent in the guest&apos;s existing conversation. Codes and passwords are not allowed.</p>
          </>
        )}
        {action !== "send_message" && (
          <Label text={action === "create_task" ? "Task title" : "Title"}>
            <Input name="title" maxLength={200} defaultValue={value?.config.title} />
          </Label>
        )}
        {action === "notify_team" && (
          <>
            <Label text="Details">
              <Textarea name="body" rows={3} maxLength={1000} defaultValue={value?.config.body} />
            </Label>
            <p className="case-none">Goes to operations and property managers as an in-app notification.</p>
          </>
        )}
        {action === "create_task" && (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Label text="Type">
              <Select name="category" defaultValue={value?.config.category ?? "housekeeping"}>
                <option value="housekeeping">Cleaning</option>
                <option value="inspection">Check</option>
                <option value="maintenance">Repair</option>
                <option value="guest_request">Guest's request</option>
                <option value="admin">Office</option>
              </Select>
            </Label>
            <Label text="Priority">
              <Select name="priority" defaultValue={value?.config.priority ?? "normal"}>
                <option value="low">Can wait</option>
                <option value="normal">Usual</option>
                <option value="high">Important</option>
                <option value="urgent">Urgent</option>
              </Select>
            </Label>
            <Label text="Assign to">
              <Select name="assigneeId" defaultValue={value?.config.assigneeId ?? ""}>
                <option value="">nobody yet</option>
                {options.staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Label>
          </div>
        )}
        <p className="case-none">
          Words we fill in from the booking: {Object.keys(PLACEHOLDERS).map((k) => `{${k}}`).join("  ")}
        </p>
      </div>

      {state && !state.ok && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="btn btn-primary">
          {pending ? "Saving…" : "Save draft and preview"}
        </button>
      </div>
    </form>
  );
}

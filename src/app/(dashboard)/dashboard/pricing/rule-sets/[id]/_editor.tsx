"use client";

/**
 * Windows and buttons of one set of price rules. People type whole money and
 * whole percents; the actions take cents and fractions, so it is converted here.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { EntityModal } from "@/components/forms/entity-modal";
import { Field } from "@/components/ui/field";
import { askConfirm } from "@/components/ui/ask";
import {
  archivePricingRuleAction,
  archivePricingRuleSetAction,
  createMinStayRuleAction,
  createStopSellRuleAction,
  pausePricingRuleSetAction,
  updatePricingRuleSetAction,
  upsertChannelRuleAction,
  upsertCloseOutRuleAction,
  upsertDayOfWeekRuleAction,
  upsertOccupancyRuleAction,
} from "@/features/dynamic-pricing/actions";
import { majorToMinor, ruleEffectFields } from "@/features/dynamic-pricing/rule-form-pure";
import { filledFields } from "@/lib/forms/form-values-pure";
import type { ActionResult } from "@/features/projects/actions";

export type RuleFamily = "day_of_week" | "occupancy" | "close_out" | "channel" | "min_stay" | "stop_sell";

const CHANNELS: [string, string][] = [
  ["direct", "Direct"],
  ["airbnb", "Airbnb"],
  ["booking_com", "Booking.com"],
  ["vrbo", "Vrbo"],
  ["manual", "Added by hand"],
];

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function formOf(values: Record<string, unknown>): FormData {
  const out = new FormData();
  for (const [key, value] of Object.entries(values)) if (value !== undefined) out.append(key, String(value));
  return out;
}

/** Runs an action, keeps its error, refreshes the page when it worked. */
function useRun() {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  function run(action: () => Promise<ActionResult>, done?: () => void) {
    setError(null);
    start(async () => {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      done?.();
      router.refresh();
    });
  }
  return { error, setError, busy, run };
}

export function RemoveRuleButton({ ruleType, id, what }: { ruleType: RuleFamily; id: string; what: string }) {
  const { error, busy, run } = useRun();
  return (
    <>
      <button
        type="button"
        className="rule-off"
        disabled={busy}
        aria-label={`Remove rule: ${what}`}
        onClick={async () => {
          if (await askConfirm(`Remove the rule "${what}"? Prices change at once. To bring it back, add it again.`, "Remove")) {
            run(() => archivePricingRuleAction(null, formOf({ ruleType, id })));
          }
        }}
      >
        {busy ? "Removing" : "Remove"}
      </button>
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function RuleSetSwitch({ id, status }: { id: string; status: string }) {
  const { error, busy, run } = useRun();
  if (status === "archived") return null;
  const on = status === "active";
  return (
    <>
      <button
        type="button"
        className={`btn ${on ? "btn-secondary" : "btn-accent"}`}
        disabled={busy}
        onClick={async () => {
          if (on && !(await askConfirm("Pause these rules? Villas that use them take the next rules that fit, or have no price until you switch them on again.", "Pause"))) return;
          run(() => (on ? pausePricingRuleSetAction(null, formOf({ id })) : updatePricingRuleSetAction(null, formOf({ id, status: "active" }))));
        }}
      >
        {busy ? "One moment" : on ? "Pause" : "Switch on"}
      </button>
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function ArchiveRuleSetButton({ id }: { id: string }) {
  const { error, busy, run } = useRun();
  return (
    <>
      <button
        type="button"
        className="rule-off"
        disabled={busy}
        onClick={async () => {
          if (await askConfirm("Archive these price rules? They stop setting prices and cannot be switched on again.", "Archive", { danger: true })) {
            run(() => archivePricingRuleSetAction(null, formOf({ id })));
          }
        }}
      >
        {busy ? "Archiving" : "Archive these rules"}
      </button>
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export interface RuleSetValues {
  id: string;
  name: string;
  priority: number;
  currency: string;
  /** Whole money, as people type it. */
  base: string;
  min: string;
  max: string;
}

export function EditRuleSetButton({ set }: { set: RuleSetValues }) {
  const [open, setOpen] = React.useState(false);
  const { error, setError, busy, run } = useRun();

  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = filledFields(new FormData(e.currentTarget)) as Record<string, string>;
    const min = f.min ? Number(f.min) : null;
    const max = f.max ? Number(f.max) : null;
    if (min !== null && max !== null && min > max) {
      setError("The lowest price is above the highest one.");
      return;
    }
    run(
      () =>
        updatePricingRuleSetAction(
          null,
          formOf({
            id: set.id,
            name: f.name,
            currency: f.currency,
            priority: f.priority,
            baseRateMinor: majorToMinor(f.base),
            // An empty field takes the limit away.
            minRateMinor: f.min ? majorToMinor(f.min) : "",
            maxRateMinor: f.max ? majorToMinor(f.max) : "",
          }),
        ),
      () => setOpen(false),
    );
  }

  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
        Change prices
      </button>
      <EntityModal open={open} onClose={() => setOpen(false)} title="Base price and limits" description="Every rule starts from the base price. No rule can go past the limits." size="md">
        <form className="pop-form even" onSubmit={save}>
          <Field label="Name" htmlFor="set-name">
            <input id="set-name" name="name" required minLength={2} defaultValue={set.name} />
          </Field>
          <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-4">
            <Field label="Base price of a night" htmlFor="set-base">
              <input id="set-base" name="base" type="number" min={0} step="any" inputMode="decimal" required defaultValue={set.base} />
            </Field>
            <Field label="Currency" htmlFor="set-currency">
              <input id="set-currency" name="currency" required minLength={3} maxLength={8} defaultValue={set.currency} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Never below" htmlFor="set-min">
              <input id="set-min" name="min" type="number" min={0} step="any" inputMode="decimal" placeholder="No limit" defaultValue={set.min} />
            </Field>
            <Field label="Never above" htmlFor="set-max">
              <input id="set-max" name="max" type="number" min={0} step="any" inputMode="decimal" placeholder="No limit" defaultValue={set.max} />
            </Field>
          </div>
          <Field label="Order" htmlFor="set-order" help="When two sets fit the same villa equally well, the smaller number is used.">
            <input id="set-order" name="priority" type="number" min={0} max={10000} required defaultValue={set.priority} />
          </Field>
          {error && (
            <p className="pop-problem" role="alert">
              {error}
            </p>
          )}
          <div className="pop-foot">
            <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-accent" disabled={busy}>
              {busy ? "Saving" : "Save"}
            </button>
          </div>
        </form>
      </EntityModal>
    </>
  );
}

const FAMILIES: Record<RuleFamily, { label: string; help: string; save: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult> }> = {
  day_of_week: { label: "Day of the week", help: "For example, Friday and Saturday cost more.", save: upsertDayOfWeekRuleAction },
  close_out: { label: "Days before arrival", help: "For example, a discount for the last free nights.", save: upsertCloseOutRuleAction },
  occupancy: { label: "How full the villa is", help: "For example, more when most nights are taken.", save: upsertOccupancyRuleAction },
  channel: { label: "Booking channel", help: "For example, more on a platform that takes a commission.", save: upsertChannelRuleAction },
  min_stay: { label: "Shortest stay", help: "How many nights a guest has to book.", save: createMinStayRuleAction },
  stop_sell: { label: "Closed dates", help: "Dates that cannot be booked.", save: createStopSellRuleAction },
};

export function AddRuleButton({ ruleSetId, currency, variant = "accent" }: { ruleSetId: string; currency: string; variant?: "accent" | "primary" }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className={`btn btn-${variant}`} onClick={() => setOpen(true)}>
        Add a rule
      </button>
      <EntityModal open={open} onClose={() => setOpen(false)} title="New price rule" size="md">
        {open && <AddRuleForm ruleSetId={ruleSetId} currency={currency} onClose={() => setOpen(false)} />}
      </EntityModal>
    </>
  );
}

function AddRuleForm({ ruleSetId, currency, onClose }: { ruleSetId: string; currency: string; onClose: () => void }) {
  const [family, setFamily] = React.useState<RuleFamily>("day_of_week");
  const [effect, setEffect] = React.useState("up");
  const { error, setError, busy, run } = useRun();
  const changesPrice = family !== "min_stay" && family !== "stop_sell";

  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const { effect: how, amount, unit, fullFrom, fullTo, day, ...rest } = filledFields(form) as Record<string, string>;
    if (rest.startsOn && rest.endsOn && rest.endsOn < rest.startsOn) {
      setError("The last date is before the first one.");
      return;
    }
    if (rest.daysBeforeCheckinMin && Number(rest.daysBeforeCheckinMin) > Number(rest.daysBeforeCheckinMax)) {
      setError("The first number of days has to be the smaller one.");
      return;
    }
    if (fullFrom && Number(fullFrom) >= Number(fullTo)) {
      setError("The first percent has to be the smaller one.");
      return;
    }
    const days = form.getAll("day").join(",");
    run(
      () =>
        FAMILIES[family].save(
          null,
          formOf({
            ...rest,
            ruleSetId,
            ...(day && days ? { weekdayMask: days } : {}),
            ...(fullFrom ? { occupancyMin: Number(fullFrom) / 100, occupancyMax: Number(fullTo) / 100 } : {}),
            ...(changesPrice ? ruleEffectFields(how, unit, amount) : {}),
          }),
        ),
      onClose,
    );
  }

  return (
    <form className="pop-form even" onSubmit={save}>
      <Field label="What it depends on" htmlFor="rule-family" help={FAMILIES[family].help}>
        <select
          id="rule-family"
          value={family}
          onChange={(e) => {
            setFamily(e.target.value as RuleFamily);
            setEffect("up");
            setError(null);
          }}
        >
          {(Object.keys(FAMILIES) as RuleFamily[]).map((f) => (
            <option key={f} value={f}>
              {FAMILIES[f].label}
            </option>
          ))}
        </select>
      </Field>

      {family === "day_of_week" && (
        <Field label="Day" htmlFor="rule-weekday">
          <select id="rule-weekday" name="weekday" defaultValue="6">
            {WEEKDAYS.map((d, i) => (
              <option key={d} value={i + 1}>
                {d}
              </option>
            ))}
          </select>
        </Field>
      )}

      {family === "occupancy" && (
        <div className="grid grid-cols-2 gap-4">
          <Field label="Booked from, %" htmlFor="rule-full-from">
            <input id="rule-full-from" name="fullFrom" type="number" min={0} max={100} required defaultValue="80" />
          </Field>
          <Field label="Booked to, %" htmlFor="rule-full-to">
            <input id="rule-full-to" name="fullTo" type="number" min={0} max={100} required defaultValue="100" />
          </Field>
        </div>
      )}

      {family === "close_out" && (
        <div className="grid grid-cols-2 gap-4">
          <Field label="From, days before" htmlFor="rule-days-from">
            <input id="rule-days-from" name="daysBeforeCheckinMin" type="number" min={0} required defaultValue="0" />
          </Field>
          <Field label="To, days before" htmlFor="rule-days-to">
            <input id="rule-days-to" name="daysBeforeCheckinMax" type="number" min={0} required defaultValue="3" />
          </Field>
        </div>
      )}

      {family === "channel" && (
        <Field label="Channel" htmlFor="rule-channel">
          <select id="rule-channel" name="channelKey" defaultValue="airbnb">
            {CHANNELS.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      )}

      {!changesPrice && (
        <Field label="Name" htmlFor="rule-name">
          <input id="rule-name" name="name" required minLength={2} placeholder={family === "min_stay" ? "New Year week" : "Pool repair"} />
        </Field>
      )}

      {!changesPrice && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label={family === "min_stay" ? "From (optional)" : "From"} htmlFor="rule-from">
            <input id="rule-from" name="startsOn" type="date" required={family === "stop_sell"} />
          </Field>
          <Field label={family === "min_stay" ? "To (optional)" : "To"} htmlFor="rule-to">
            <input id="rule-to" name="endsOn" type="date" required={family === "stop_sell"} />
          </Field>
        </div>
      )}

      {family === "min_stay" && (
        <>
          <Field label="Nights, at least" htmlFor="rule-min-los">
            <input id="rule-min-los" name="minLos" type="number" min={1} max={365} required defaultValue="2" />
          </Field>
          <fieldset className="pop-days">
            <legend>Only on these days (optional)</legend>
            {WEEKDAYS.map((d, i) => (
              <label key={d}>
                <input type="checkbox" name="day" value={i + 1} />
                {d.slice(0, 3)}
              </label>
            ))}
          </fieldset>
        </>
      )}

      {family === "stop_sell" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Reason" htmlFor="rule-reason">
            <select id="rule-reason" name="reason" defaultValue="manual">
              <option value="maintenance_buffer">Repairs</option>
              <option value="owner_hold">Kept for the owner</option>
              <option value="operational_risk">Not safe to host</option>
              <option value="channel_strategy">Sales plan</option>
              <option value="manual">Other</option>
            </select>
          </Field>
          <Field label="Where" htmlFor="rule-where">
            <select id="rule-where" name="channelKey" defaultValue="">
              <option value="">On every channel</option>
              {CHANNELS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label} only
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}

      {changesPrice && (
        <>
          <Field label="What happens to the price" htmlFor="rule-effect">
            <select id="rule-effect" name="effect" value={effect} onChange={(e) => setEffect(e.target.value)}>
              <option value="up">Goes up</option>
              <option value="down">Goes down</option>
              {family === "close_out" && <option value="close">The night is closed</option>}
            </select>
          </Field>
          {effect !== "close" && (
            <div className="grid grid-cols-2 gap-4">
              <Field label="By how much" htmlFor="rule-amount">
                <input id="rule-amount" name="amount" type="number" min={0.01} step="any" inputMode="decimal" required defaultValue="10" />
              </Field>
              <Field label="In" htmlFor="rule-unit">
                <select id="rule-unit" name="unit" defaultValue="percent">
                  <option value="percent">Percent</option>
                  <option value="money">{currency}</option>
                </select>
              </Field>
            </div>
          )}
        </>
      )}

      {error && (
        <p className="pop-problem" role="alert">
          {error}
        </p>
      )}
      <div className="pop-foot">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="btn btn-accent" disabled={busy}>
          {busy ? "Saving" : "Add rule"}
        </button>
      </div>
    </form>
  );
}

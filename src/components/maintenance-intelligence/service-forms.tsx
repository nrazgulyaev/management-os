"use client";

import { inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { Choice, FormButton, Row } from "@/components/finance/finance-form";
import { createMaintenanceTemplateAction, createVillaMaintenancePlanAction } from "@/features/maintenance-intelligence/actions";
import type { MaintenanceTemplateRow } from "@/features/maintenance-intelligence/services";
import { everySaid, prioritySaid } from "@/features/operations/ops-words";
import { send } from "./service-buttons";
import { KINDS, needsEmpty } from "./words";

const OFTEN = ["daily", "twice_weekly", "weekly", "biweekly", "monthly", "quarterly", "yearly"];
const GUESTS = { fine: "Fine with guests inside", empty: "Only in an empty villa" };

interface Rhythm {
  frequency: string;
  days: string;
  minutes: string;
  priority: string;
  guests: "fine" | "empty";
}
const usual: Rhythm = { frequency: "monthly", days: "", minutes: "60", priority: "normal", guests: "fine" };
const rhythmOf = (t: MaintenanceTemplateRow): Rhythm => ({
  frequency: t.defaultFrequency,
  days: t.defaultFrequency === "custom" ? String(t.defaultIntervalDays ?? "") : "",
  minutes: String(t.defaultDurationMinutes),
  priority: t.defaultPriority,
  guests: needsEmpty(t) ? "empty" : "fine",
});
/** Work that needs an empty villa also closes its calendar for that time. */
const guestRules = (guests: Rhythm["guests"]) => ({
  canBeDoneWhileOccupied: guests === "fine",
  requiresVillaEmpty: guests === "empty",
  guestDisruptionLevel: guests === "fine" ? "low" : "medium",
});

function RhythmRows({ v, set }: { v: Rhythm; set: (part: Partial<Rhythm>) => void }) {
  const custom = v.frequency === "custom";
  return (
    <>
      <Row label="How often">
        <select className={selectCls} value={v.frequency} onChange={(e) => set({ frequency: e.target.value })}>
          {OFTEN.map((f) => (
            <option key={f} value={f}>
              {everySaid(f, null)}
            </option>
          ))}
          <option value="custom">My own number of days</option>
        </select>
      </Row>
      {custom && (
        <Row label="Days between visits">
          <input required type="number" inputMode="numeric" min={1} max={3650} className={inputCls} value={v.days} onChange={(e) => set({ days: e.target.value })} />
        </Row>
      )}
      <Row label="How long, minutes">
        <input required type="number" inputMode="numeric" min={5} max={1440} className={inputCls} value={v.minutes} onChange={(e) => set({ minutes: e.target.value })} />
      </Row>
      <Row label="How important" wide={!custom}>
        <select className={selectCls} value={v.priority} onChange={(e) => set({ priority: e.target.value })}>
          {["low", "normal", "high", "urgent"].map((p) => (
            <option key={p} value={p}>
              {prioritySaid(p)}
            </option>
          ))}
        </select>
      </Row>
      <Choice label="Guests" name="guests" value={v.guests} options={GUESTS} onChange={(guests) => set({ guests })} />
    </>
  );
}

export function PlanButton({ villas, kinds }: { villas: { id: string; label: string }[]; kinds: MaintenanceTemplateRow[] }) {
  return (
    <FormButton
      label="Add a plan"
      title="Add a service plan"
      description="The first visit is due after one full period from today."
      submit="Add"
      size="lg"
      initial={{ villaId: "", templateId: "", name: "", ...usual }}
      save={(v) =>
        send(createVillaMaintenancePlanAction, {
          villaId: v.villaId,
          templateId: v.templateId,
          planName: v.name,
          frequency: v.frequency,
          intervalDays: v.frequency === "custom" ? v.days : "",
          durationMinutes: v.minutes,
          priority: v.priority,
          ...guestRules(v.guests),
        })
      }
    >
      {(v, set) => (
        <>
          <Row label="Villa">
            <select required className={selectCls} value={v.villaId} onChange={(e) => set({ villaId: e.target.value })}>
              <option value="" disabled>
                Choose
              </option>
              {villas.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Kind of service">
            <select
              required
              className={selectCls}
              value={v.templateId}
              onChange={(e) => {
                const kind = kinds.find((k) => k.id === e.target.value);
                const before = kinds.find((k) => k.id === v.templateId);
                set({ templateId: e.target.value, ...(kind && { ...rhythmOf(kind), name: !v.name || v.name === before?.name ? kind.name : v.name }) });
              }}
            >
              <option value="" disabled>
                Choose
              </option>
              {kinds.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Name" hint="It becomes the name of the task" wide>
            <input required minLength={2} maxLength={160} className={inputCls} value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <RhythmRows v={v} set={set} />
        </>
      )}
    </FormButton>
  );
}

export function KindButton() {
  return (
    <FormButton
      label="Add a kind"
      title="Add a kind of service"
      submit="Add"
      size="lg"
      initial={{ name: "", category: "", description: "", ...usual }}
      save={(v) =>
        send(createMaintenanceTemplateAction, {
          key: `${v.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 50)}_${Date.now().toString(36)}`,
          name: v.name,
          category: v.category,
          description: v.description,
          defaultFrequency: v.frequency,
          defaultIntervalDays: v.frequency === "custom" ? v.days : "",
          defaultDurationMinutes: v.minutes,
          defaultPriority: v.priority,
          ...guestRules(v.guests),
        })
      }
    >
      {(v, set) => (
        <>
          <Row label="Name">
            <input required minLength={2} maxLength={160} className={inputCls} placeholder="Roof and gutters" value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Row label="What it is about">
            <select required className={selectCls} value={v.category} onChange={(e) => set({ category: e.target.value })}>
              <option value="" disabled>
                Choose
              </option>
              {Object.entries(KINDS).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </Row>
          <RhythmRows v={v} set={set} />
          <Row label="What to do" wide>
            <textarea rows={3} maxLength={1000} className={textareaCls} value={v.description} onChange={(e) => set({ description: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

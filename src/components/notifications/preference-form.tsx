"use client";

import * as React from "react";
import { Choice, FormButton, Row } from "@/components/finance/finance-form";
import { updateNotificationPreferenceAction } from "@/features/notifications/actions";
import { ABOUT, CHANNEL, about } from "./words";

export interface PreferenceValues {
  id?: string;
  who: "global" | "user" | "owner" | "role";
  appUserId: string;
  ownerId: string;
  roleKey: string;
  channel: string;
  templateKey: string;
  enabled: "true" | "false";
  quietHoursStart: string;
  quietHoursEnd: string;
}

export const EMPTY_RULE: PreferenceValues = { who: "global", appUserId: "", ownerId: "", roleKey: "", channel: "email", templateKey: "low_stock_alert", enabled: "true", quietHoursStart: "", quietHoursEnd: "" };

type Option = { id: string; label: string };

/** One rule: who gets what kind of message, where, and when not to disturb. */
export function PreferenceForm({ label, className, initial = EMPTY_RULE, users, owners, roles }: { label: string; className?: string; initial?: PreferenceValues; users: Option[]; owners: Option[]; roles: Option[] }) {
  const known = initial.templateKey in ABOUT ? ABOUT : { ...ABOUT, [initial.templateKey]: about(initial.templateKey) };
  return (
    <FormButton
      label={label}
      className={className}
      title={initial.id ? "Change the rule" : "New rule"}
      description="A rule for one person is stronger than a rule for a role, and that one is stronger than a rule for everyone."
      submit="Save the rule"
      initial={initial}
      save={async (v) => {
        const fd = new FormData();
        if (v.id) fd.set("id", v.id);
        if (v.who === "user") fd.set("appUserId", v.appUserId);
        if (v.who === "owner") fd.set("ownerId", v.ownerId);
        if (v.who === "role") fd.set("roleKey", v.roleKey);
        for (const k of ["channel", "templateKey", "enabled", "quietHoursStart", "quietHoursEnd"] as const) fd.set(k, v[k]);
        const res = await updateNotificationPreferenceAction(null, fd);
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    >
      {(v, set) => (
        <>
          <Choice label="For whom" name="who" value={v.who} options={{ global: "Everyone", user: "One person", role: "A role", owner: "An owner" }} onChange={(who) => set({ who })} />
          {v.who === "user" && <Pick label="Person" value={v.appUserId} options={users} onChange={(appUserId) => set({ appUserId })} />}
          {v.who === "owner" && <Pick label="Owner" value={v.ownerId} options={owners} onChange={(ownerId) => set({ ownerId })} />}
          {v.who === "role" && <Pick label="Role" value={v.roleKey} options={roles} onChange={(roleKey) => set({ roleKey })} />}
          <Row label="About what" wide>
            <select value={v.templateKey} onChange={(e) => set({ templateKey: e.target.value })}>
              {Object.entries(known).map(([k, text]) => (
                <option key={k} value={k}>
                  {text}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Where">
            <select value={v.channel} onChange={(e) => set({ channel: e.target.value })}>
              {Object.entries(CHANNEL).map(([k, text]) => (
                <option key={k} value={k}>
                  {text}
                </option>
              ))}
            </select>
          </Row>
          <Choice label="Send it?" name="enabled" value={v.enabled} options={{ true: "Send", false: "Do not send" }} onChange={(enabled) => set({ enabled })} />
          <Row label="Do not disturb from">
            <input type="time" value={v.quietHoursStart} onChange={(e) => set({ quietHoursStart: e.target.value })} />
          </Row>
          <Row label="Until">
            <input type="time" value={v.quietHoursEnd} onChange={(e) => set({ quietHoursEnd: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

function Pick({ label, value, options, onChange }: { label: string; value: string; options: Option[]; onChange: (id: string) => void }) {
  return (
    <Row label={label} wide>
      <select required value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

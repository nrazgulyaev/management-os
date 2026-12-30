"use client";

import * as React from "react";
import { Choice, Problem, Row, useSave } from "@/components/finance/finance-form";
import { updateCurrentUserNotificationPreferenceAction } from "@/features/notifications/actions";
import { ABOUT, CHANNEL } from "./words";

const FOR_TEAM = ["internal_daily_digest", "low_stock_alert", "cleaning_assigned", "turnover_sla_alert", "direct_booking.request_submitted", "guest_ai.handoff_created", "compliance_expiry"];

/** The signed-in person decides for themselves. */
export function SelfPreferenceForm() {
  const [v, setV] = React.useState({ templateKey: FOR_TEAM[0]!, channel: "email", enabled: "true" as "true" | "false", quietHoursStart: "", quietHoursEnd: "" });
  const [saved, setSaved] = React.useState(false);
  const { busy, error, run } = useSave(() => setSaved(true));
  const set = (part: Partial<typeof v>) => {
    setSaved(false);
    setV((old) => ({ ...old, ...part }));
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const fd = new FormData();
          for (const [k, value] of Object.entries(v)) fd.set(k, value);
          const res = await updateCurrentUserNotificationPreferenceAction(null, fd);
          return res.ok ? { ok: true } : { ok: false, error: res.error };
        });
      }}
    >
      <div className="fin-form">
        <Row label="About what">
          <select value={v.templateKey} onChange={(e) => set({ templateKey: e.target.value })}>
            {FOR_TEAM.map((k) => (
              <option key={k} value={k}>
                {ABOUT[k]}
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
        <Row label="Do not disturb from">
          <input type="time" value={v.quietHoursStart} onChange={(e) => set({ quietHoursStart: e.target.value })} />
        </Row>
        <Row label="Until">
          <input type="time" value={v.quietHoursEnd} onChange={(e) => set({ quietHoursEnd: e.target.value })} />
        </Row>
        <Choice label="Send it to me?" name="enabled" value={v.enabled} options={{ true: "Send", false: "Do not send" }} onChange={(enabled) => set({ enabled })} />
      </div>
      <Problem>{error}</Problem>
      <div className="chat-press handed-acts">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Save for me"}
        </button>
        {saved && <span role="status">Saved.</span>}
      </div>
    </form>
  );
}

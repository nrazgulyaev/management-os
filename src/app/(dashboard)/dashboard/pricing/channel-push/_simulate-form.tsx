"use client";

import { useActionState } from "react";
import { simulateChannelPushAction } from "@/features/dynamic-pricing/actions";
import { PUSH_CHANNELS, PUSH_KINDS } from "./_labels";

export function SimulatePushFormDs({ ruleSets }: { ruleSets: { id: string; name: string }[] }) {
  const [state, dispatch, pending] = useActionState(simulateChannelPushAction, null);
  return (
    <form action={dispatch} className="price-ask" data-six>
      <label>
        <span>Price rules</span>
        <select name="ruleSetId" required className="select">
          {ruleSets.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>What to show</span>
        <select name="eventType" defaultValue="rate_update" className="select">
          {Object.entries(PUSH_KINDS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Channel</span>
        <select name="channelKey" defaultValue="airbnb" className="select">
          {Object.entries(PUSH_CHANNELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>From</span>
        <input name="dateStart" type="date" required className="input" />
      </label>
      <label>
        <span>To</span>
        <input name="dateEnd" type="date" required className="input" />
      </label>
      <button type="submit" disabled={pending} className="btn btn-accent">
        {pending ? "Making" : "Make preview"}
      </button>
      {state && (
        <p role="status" data-bad={!state.ok || undefined}>
          {state.ok ? "Preview made, it is first in the list below." : state.error}
        </p>
      )}
    </form>
  );
}

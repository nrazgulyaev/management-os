"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ActButton } from "@/components/direct-booking/act-button";
import {
  vendorAcceptFulfilmentAction,
  vendorDeclineFulfilmentAction,
  vendorMarkCompletedAction,
  vendorMarkInProgressAction,
  vendorUpdateEtaAction,
} from "@/features/service-fulfilment/actions";

/** What the supplier can answer from the link: yes or no, then when they come, started, done. */
export function VendorSteps({ token, waiting, working, started, arrives }: { token: string; waiting: boolean; working: boolean; started: boolean; arrives: string }) {
  if (waiting) {
    return (
      <div className="go">
        <ActButton action={vendorAcceptFulfilmentAction} values={{ token }} label="Yes, I will do it" look="btn-primary" />
        <ActButton action={vendorDeclineFulfilmentAction} values={{ token }} label="No, I cannot" ask={{ text: "Tell us why, so we can plan better", name: "reason", label: "A few words", min: 0 }} />
      </div>
    );
  }
  return (
    <>
      <div className="go">
        {started ? (
          <ActButton action={vendorMarkCompletedAction} values={{ token }} label="It is done" look="btn-primary" confirm={{ text: "Is everything done? The guest is told." }} />
        ) : (
          working && <ActButton action={vendorMarkInProgressAction} values={{ token }} label="I have started" look="btn-primary" />
        )}
      </div>
      {working && <ArrivalForm token={token} arrives={arrives} />}
    </>
  );
}

function ArrivalForm({ token, arrives }: { token: string; arrives: string }) {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const [said, say] = React.useState<{ bad: boolean; text: string } | null>(null);
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData();
    form.set("token", token);
    // The field has no zone; everybody here reads it as Bali time.
    form.set("etaAt", `${new FormData(e.currentTarget).get("at")}:00+08:00`);
    start(async () => {
      const res = await vendorUpdateEtaAction(null, form).catch(() => null);
      say(res?.ok ? { bad: false, text: "Saved, we see it." } : { bad: true, text: (res && !res.ok && res.error) || "That did not work. Try again." });
      router.refresh();
    });
  };
  return (
    <form onSubmit={submit} className="when">
      <label>
        When will you arrive?
        <input type="datetime-local" name="at" required defaultValue={arrives} />
      </label>
      <button type="submit" className="btn btn-secondary" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </button>
      {said && (
        <p className="said" data-bad={said.bad || undefined} role={said.bad ? "alert" : "status"}>
          {said.text}
        </p>
      )}
    </form>
  );
}

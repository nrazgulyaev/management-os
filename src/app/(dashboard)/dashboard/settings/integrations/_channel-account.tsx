"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ConfirmModal } from "@/components/ui/modal";
import { saveChannelAccountAction } from "@/features/channels/delivery-actions";
import type { AccountSettings } from "@/features/channels/delivery-queries";

/** The delivery account's key. It is written, never read back. */
export function ChannelAccountForm({ account }: { account: AccountSettings }) {
  const router = useRouter();
  const [apiKey, setApiKey] = React.useState("");
  const [environment, setEnvironment] = React.useState<"staging" | "production">(account.environment ?? "staging");
  const [ask, setAsk] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [outcome, setOutcome] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    setBusy(true);
    setOutcome(null);
    try {
      const r = await saveChannelAccountAction({ apiKey, environment });
      if (r.ok) {
        setApiKey("");
        setOutcome({ ok: true, text: r.warning ?? "The key was accepted and saved." });
        router.refresh();
      } else setOutcome({ ok: false, text: r.error });
    } catch {
      setOutcome({ ok: false, text: "That did not work. Check your connection and try again." });
    }
    setBusy(false);
  }

  return (
    <form
      className="ch-picker"
      onSubmit={(e) => {
        e.preventDefault();
        if (account.connected || environment === "production") setAsk(true);
        else void save();
      }}
    >
      <label className="field">
        <span className="field-label">{account.connected ? "New key (the saved one is not shown)" : "API key"}</span>
        <input className="input" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} maxLength={500} />
      </label>
      <label className="field">
        <span className="field-label">Environment</span>
        <select className="select" value={environment} onChange={(e) => setEnvironment(e.target.value as "staging" | "production")}>
          <option value="staging">Test: nothing reaches real guests</option>
          <option value="production">Production: real platforms</option>
        </select>
      </label>
      <button type="submit" className="btn btn-accent" disabled={busy || apiKey.trim().length < 10}>
        {busy ? "Checking the key…" : account.connected ? "Replace key" : "Connect"}
      </button>
      {outcome && (
        <p role={outcome.ok ? "status" : "alert"} className={`ch-note${outcome.ok ? "" : " text-danger"}`}>
          {outcome.text}
        </p>
      )}
      <ConfirmModal
        open={ask}
        onOpenChange={setAsk}
        title={account.connected ? "Replace the saved key?" : "Connect to real platforms?"}
        body={
          environment === "production"
            ? "This is the production environment: villas that you switch on later change real listings."
            : "The new key is used from now on for sending and for reading bookings."
        }
        confirmLabel={account.connected ? "Replace key" : "Connect"}
        onConfirm={save}
      />
    </form>
  );
}

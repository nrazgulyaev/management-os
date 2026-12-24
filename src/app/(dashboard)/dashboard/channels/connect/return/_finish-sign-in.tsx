"use client";

import * as React from "react";
import Link from "next/link";
import { finishChannelSignInAction } from "@/features/channels/delivery-actions";
import { ListingPicker } from "../../_listing-picker";

type Done = { ok: true; connectionId: string; villaId: string; villaName: string } | { ok: false; error: string };

export function FinishSignIn({ state, channelId, channelName }: { state: string; channelId: string; channelName: string }) {
  const [done, setDone] = React.useState<Done | null>(null);

  React.useEffect(() => {
    finishChannelSignInAction({ state, channelId })
      .then(setDone)
      .catch(() => setDone({ ok: false, error: "That did not work. Reload the page to try again." }));
  }, [state, channelId]);

  if (!done) return <p className="cw-help" role="status">Finishing the sign-in…</p>;
  if (!done.ok) {
    return (
      <div className="card card-pad">
        <p role="alert" className="text-[14px] text-ink mb-2">{done.error}</p>
        <p className="text-[13px] text-ink-3 mb-3">
          A sign-in works for two hours, and only for the company that started it. Check that you are signed in here as the same person.
        </p>
        <Link href="/dashboard/channels" className="btn btn-accent">Back to Channels</Link>
      </div>
    );
  }
  return (
    <div className="card card-pad">
      <p className="text-[14px] text-ink-2 mb-3">
        Signed in. <strong>{done.villaName}</strong> is in observation: nothing changes on {channelName} until you press Go live.
      </p>
      <ListingPicker
        villaId={done.villaId}
        villaName={done.villaName}
        channel="airbnb"
        channelName={channelName}
        connect="sign_in"
        signedInConnectionId={done.connectionId}
      />
    </div>
  );
}

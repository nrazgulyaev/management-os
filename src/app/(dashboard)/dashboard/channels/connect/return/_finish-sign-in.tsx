"use client";

import * as React from "react";
import Link from "next/link";
import { WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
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

  if (!done) {
    return (
      <p className="case-none" role="status">
        Finishing the sign-in…
      </p>
    );
  }
  if (!done.ok) {
    return (
      <WorkEmpty photo="villa-hillside" title="It did not work" actions={<Link href="/dashboard/channels" className="btn btn-primary">Back to channels</Link>}>
        {done.error} A sign-in works for two hours, and only for the person and the company that started it.
      </WorkEmpty>
    );
  }
  return (
    <WorkCard title={done.villaName} note={`Nothing changes on ${channelName} until you press Go live`}>
      <div className="ch-screen">
        <ListingPicker villaId={done.villaId} villaName={done.villaName} channel="airbnb" channelName={channelName} connect="sign_in" signedInConnectionId={done.connectionId} />
      </div>
    </WorkCard>
  );
}

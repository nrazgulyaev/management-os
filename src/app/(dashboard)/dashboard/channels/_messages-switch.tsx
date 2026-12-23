"use client";

import { setVillaMessagesAction } from "@/features/channels/delivery-actions";
import { Confirmed } from "./_send-controls";

export function MessagesSwitch({ villaId, villaName, on }: { villaId: string; villaName: string; on: boolean }) {
  return (
    <Confirmed
      label={on ? "Turn messages off" : "Turn messages on"}
      className="btn btn-secondary btn-sm max-lg:min-h-11"
      title={on ? `Turn messages off for ${villaName}?` : `Turn messages on for ${villaName}?`}
      body={
        on
          ? "New guest messages and reviews of this villa stop coming into Arconique. Answer them on the platforms. What is already here stays."
          : "Guest messages and reviews of this villa come into the inbox, and can be answered from there once the villa is live. The service provider may charge for it."
      }
      confirmLabel={on ? "Turn off" : "Turn on"}
      run={async () => {
        const r = await setVillaMessagesAction({ villaId, on: !on });
        return r.ok ? { ok: true, text: on ? "Messages are off." : "Messages are on." } : { ok: false, text: r.error };
      }}
    />
  );
}

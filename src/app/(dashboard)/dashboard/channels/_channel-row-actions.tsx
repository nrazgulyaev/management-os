"use client";

import { useActionState } from "react";
import {
  archiveChannelAction,
  unarchiveChannelAction,
} from "@/features/channels/actions";
import { ChannelModalButton, type ChannelData } from "./_channel-modal";

const btn =
  "btn btn-ghost btn-sm";

export function ChannelRowActions({ channel }: { channel: ChannelData }) {
  const [, archive, archiving] = useActionState(archiveChannelAction, null);
  const [, unarchive, unarchiving] = useActionState(unarchiveChannelAction, null);
  const archived = channel.status === "archived";

  return (
    <div className="quiet-acts">
      <ChannelModalButton
        mode="edit"
        channel={channel}
        triggerClassName={btn}
        triggerLabel="Edit"
      />
      {archived ? (
        <form action={unarchive}>
          <input type="hidden" name="id" value={channel.id} />
          <button type="submit" disabled={unarchiving} className={btn}>
            {unarchiving ? "…" : "Use again"}
          </button>
        </form>
      ) : (
        <form action={archive}>
          <input type="hidden" name="id" value={channel.id} />
          <button type="submit" disabled={archiving} className={btn}>
            {archiving ? "…" : "Put away"}
          </button>
        </form>
      )}
    </div>
  );
}

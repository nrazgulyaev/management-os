"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ConfirmModal } from "@/components/ui/modal";
import { goLiveAction, openLeftoverNightsAction, retryVillaSendingAction, setChannelSendingAction } from "@/features/channels/delivery-actions";

type Outcome = { ok: boolean; text: string } | null;

/** A button that asks first, runs one action and says what came of it. */
export function Confirmed({
  label,
  className,
  title,
  body,
  confirmLabel,
  destructive,
  disabled,
  run,
}: {
  label: string;
  className: string;
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  disabled?: boolean;
  run: () => Promise<Outcome>;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [outcome, setOutcome] = React.useState<Outcome>(null);
  return (
    <span className="ch-control">
      <button type="button" className={className} disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </button>
      {outcome && (
        <span role={outcome.ok ? "status" : "alert"} className={outcome.ok ? "ch-note" : "ch-note text-danger"}>
          {outcome.text}
        </span>
      )}
      <ConfirmModal
        open={open}
        onOpenChange={setOpen}
        title={title}
        body={body}
        confirmLabel={confirmLabel}
        intent={destructive ? "destructive" : "confirm"}
        onConfirm={async () => {
          setOutcome(await run().catch(() => ({ ok: false, text: "That did not work. Check your connection and try again." })));
          router.refresh();
        }}
      />
    </span>
  );
}

const KEEPS = "Bookings from the platforms keep arriving.";

export function SendingSwitch({
  scope,
  targetId,
  name,
  stopped,
}: {
  scope: "company" | "villa" | "channel";
  targetId?: string;
  /** Villa name, or "Airbnb · Villa name" for one channel. Not used for the company. */
  name?: string;
  stopped: boolean;
}) {
  const what = scope === "company" ? "the whole company" : name!;
  const label = stopped
    ? scope === "company" ? "Resume sending" : scope === "villa" ? "Resume villa" : "Resume prices"
    : scope === "company" ? "Emergency stop: all villas" : scope === "villa" ? "Stop this villa" : "Stop prices";
  const body = stopped
    ? scope === "channel"
      ? `Current prices for ${what} are sent to the platform again.`
      : `Everything that changed while stopped is sent to the platforms of ${what} now.`
    : scope === "channel"
      ? `Only prices for ${what} stop: the platform keeps its current prices. Free and taken dates are still sent, so it cannot sell a booked night. ${KEEPS}`
      : `Nothing is sent to any platform for ${what}: no prices and no dates. The platforms keep selling with what they have now, so a booking made here will NOT close its nights there. Close them on the platform by hand. ${KEEPS}`;
  return (
    <Confirmed
      label={label}
      className={stopped ? "btn btn-primary btn-sm" : scope === "company" ? "btn btn-danger btn-sm" : "btn btn-secondary btn-sm"}
      title={stopped ? `Resume sending for ${what}?` : scope === "channel" ? `Stop prices for ${what}?` : `Stop sending for ${what}?`}
      body={body}
      confirmLabel={stopped ? "Resume" : "Stop"}
      destructive={!stopped}
      run={async () => {
        const r = await setChannelSendingAction({ scope, targetId, stopped: !stopped });
        return r.ok ? { ok: true, text: stopped ? "Resumed." : "Stopped." } : { ok: false, text: r.error };
      }}
    />
  );
}

export function RetryButton({ villaId, villaName }: { villaId: string; villaName: string }) {
  return (
    <Confirmed
      label="Try again now"
      className="btn btn-secondary btn-sm"
      title={`Send ${villaName} again?`}
      body="Everything still waiting or refused for this villa is sent to its platforms again. If the reason has not been fixed, it will be refused again."
      confirmLabel="Send again"
      run={async () => {
        const r = await retryVillaSendingAction(villaId);
        if (!r.ok) return { ok: false, text: r.error };
        return { ok: true, text: r.count === 0 ? "Nothing was waiting." : `${r.count} change(s) queued. They go out within a minute.` };
      }}
    />
  );
}

export function GoLiveButton({ villaId, villaName, platforms, disabled }: { villaId: string; villaName: string; platforms: string[]; disabled: boolean }) {
  const on = platforms.join(" and ");
  return (
    <Confirmed
      label={`Go live on ${on}`}
      className="btn btn-accent"
      disabled={disabled}
      title={`Go live: ${villaName} on ${on}?`}
      body={`The calendar and prices on ${on} are overwritten at once with the ones from Arconique. Nights that are free here become bookable there, and nights taken here are closed there. Calendar links for these platforms are switched off.`}
      confirmLabel="Go live"
      run={async () => {
        const r = await goLiveAction(villaId);
        if (!r.ok) return { ok: false, text: r.error };
        const failed = r.failed.map((f) => `${f.channel} was NOT switched on: ${f.reason}`).join(" ");
        return { ok: r.failed.length === 0, text: `Live on ${r.live.join(", ")}. ${failed}`.trim() };
      }}
    />
  );
}

export function OpenNightsButton({ blockId, dates, villaName }: { blockId: string; dates: string; villaName: string }) {
  return (
    <Confirmed
      label="Open these nights"
      className="btn btn-secondary btn-sm"
      title={`Open ${dates} at ${villaName}?`}
      body="They become bookable on every connected platform within a minute. First make sure on the platform that nobody has booked them."
      confirmLabel="Open nights"
      destructive
      run={async () => {
        const r = await openLeftoverNightsAction(blockId);
        return r.ok ? { ok: true, text: "Opened." } : { ok: false, text: r.error };
      }}
    />
  );
}

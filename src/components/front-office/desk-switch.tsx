import { ToolSwitch } from "@/components/calendar/tool-switch";

/** The quiet line that moves the whole company to the manager's desk and back. */
export function DeskSwitch({ on }: { on: boolean }) {
  return (
    <p className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-tertiary">
      {!on && <span>Arrivals, cleaning, messages and unpaid bookings on one screen, for your whole team.</span>}
      <ToolSwitch tool="managerDesk" on={!on} label={on ? "Use the previous overview" : "Try the manager's desk"} />
    </p>
  );
}

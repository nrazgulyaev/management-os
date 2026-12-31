import Link from "next/link";
import type { VillaPlan } from "@/features/operations/cleaning-plan";
import { CleanerPicker, GiveButton, MoveCleaningButton, PlanCleaningButton, PlanDayButton } from "./buttons";

/** The one button that moves a villa forward. `canAssign`: the viewer may choose who cleans. */
export function StepAction({ villa, day, name, canAssign }: { villa: VillaPlan; day: string; name: (id: string | null) => string; canAssign: boolean }) {
  const s = villa.step;
  const link = (href: string, label: string) => (
    <Link href={href} className="btn btn-primary">
      {label}
    </Link>
  );
  switch (s.kind) {
    case "closed":
      return villa.arriving ? link(`/dashboard/bookings/${villa.arriving.bookingId}`, "Move the guest") : null;
    case "guest_inside":
      return link("/dashboard/front-office/departures", "Check the guest out");
    case "not_planned":
      return <PlanCleaningButton villaId={villa.villaId} bookingId={villa.leaving?.bookingId || undefined} day={day} />;
    case "no_cleaners":
      return canAssign ? link("/dashboard/settings/team", "Open the team") : null;
    case "no_room":
      return (
        <>
          <MoveCleaningButton taskId={s.taskId} />
          {canAssign && <CleanerPicker taskId={s.taskId} villa={villa.villaCode} />}
        </>
      );
    case "stuck":
      return link(`/dashboard/operations/housekeeping/${s.taskId}`, "See the problem");
    case "check":
      return link(`/dashboard/operations/housekeeping/${s.taskId}`, "Check the photos");
    case "give":
      return canAssign ? (
        <>
          <GiveButton taskId={s.taskId} cleanerId={s.cleanerId} name={name(s.cleanerId)} />
          <CleanerPicker taskId={s.taskId} villa={villa.villaCode} label="Someone else" />
        </>
      ) : (
        <PlanDayButton day={day} label={`Give to ${name(s.cleanerId)}`} />
      );
    case "swap":
      return canAssign ? <GiveButton taskId={s.taskId} cleanerId={s.cleanerId} name={name(s.cleanerId)} /> : null;
    case "late":
      return !s.doing && !s.leaves && canAssign ? (
        <CleanerPicker taskId={s.taskId} villa={villa.villaCode} className="btn btn-primary" label="Put it first" />
      ) : villa.arriving ? (
        link(`/dashboard/bookings/${villa.arriving.bookingId}`, "Tell the guest")
      ) : null;
    default:
      return null;
  }
}

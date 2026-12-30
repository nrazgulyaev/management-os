import type { CleaningPlan, VillaPlan } from "@/features/operations/cleaning-plan";
import { needsPerson } from "@/features/operations/cleaning-plan-pure";
import { StepAction } from "./step-action";
import { hhmm, stepWords } from "./words";

export const cleanerName = (plan: CleaningPlan) => {
  const names = new Map(plan.cleaners.map((c) => [c.id, c.name.split(/\s+/)[0]!]));
  return (id: string | null) => (id && names.get(id)) || "A cleaner";
};

const guestAt = (v: VillaPlan) => (v.arriving && !v.arriving.here ? v.arriving.at.getTime() : Infinity);

/** Villas where the plan needs a person, the earliest guest first. */
export const villasToSort = (plan: CleaningPlan) =>
  plan.villas.filter((v) => needsPerson(v.step) && (v.step.kind !== "closed" || v.arriving)).sort((a, b) => guestAt(a) - guestAt(b) || a.villaCode.localeCompare(b.villaCode));

/** What to do now about each villa that is not on its way to being ready. */
export function PrepareVillas({
  plan,
  villas,
  photos,
  instead,
  canAssign,
}: {
  plan: CleaningPlan;
  villas: VillaPlan[];
  photos: Record<string, string>;
  /** Booking id to villas it could move to. */
  instead: Record<string, string[]>;
  canAssign: boolean;
}) {
  const name = cleanerName(plan);
  return (
    <ul className="prep">
      {villas.map((v) => {
        const w = stepWords(v, name, v.arriving ? instead[v.arriving.bookingId] : undefined);
        const photo = photos[v.villaId];
        return (
          <li key={v.villaId} style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
            <span className="code">
              {v.villaCode}
              {v.arriving && !v.arriving.here && <em>{`${v.arriving.guest} at ${hhmm(v.arriving.at)}`}</em>}
            </span>
            <h3>{w.title}</h3>
            <p>{w.advice}</p>
            <div className="acts">
              <StepAction villa={v} day={plan.day} name={name} canAssign={canAssign} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

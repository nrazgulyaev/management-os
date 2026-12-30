import Link from "next/link";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import type { GuestJourneyRule } from "@/lib/db/schema/guest-journey";
import { HOME } from "./journey-parts";
import { OFFERS, RULE_STATE, STAGES, stateOf, whenSaid } from "./words";

/** Offers in the order the guest lives through them. */
export function OfferRules({ rules }: { rules: GuestJourneyRule[] }) {
  const live = rules.filter((r) => r.status !== "archived");
  const parts = [
    ...Object.entries(STAGES).map(([key, label]) => ({ label, rows: live.filter((r) => r.journeyStage === key) })),
    { label: "Removed", rows: rules.filter((r) => r.status === "archived") },
  ].filter((p) => p.rows.length > 0);
  return (
    <WorkCard title="What guests are offered" count={live.length} note="In the order of the stay">
      {parts.map(({ label, rows }) => (
        <div className="work-group" key={label}>
          <h3>
            {label} <span>{rows.length}</span>
          </h3>
          <ul className="stays suppliers">
            {rows.map((r) => {
              const state = stateOf(RULE_STATE, r.status);
              return (
                <li key={r.id} data-past={r.status === "archived" || undefined}>
                  <div className="who">
                    <Link href={`${HOME}/rules/${r.id}`}>{r.name}</Link>
                    <small>{r.suggestionType ? (OFFERS[r.suggestionType] ?? r.suggestionType) : "Nothing on the page"}</small>
                  </div>
                  <div className="reach">
                    <span>{whenSaid(r.triggerAnchor, r.offsetMinutes)}</span>
                  </div>
                  <StateDot tone={state.tone}>{state.label}</StateDot>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </WorkCard>
  );
}

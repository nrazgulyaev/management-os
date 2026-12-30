import { StateDot } from "@/components/dashboard/work-page";
import { FlagRatingButton, HideRatingButton } from "@/components/service-fulfilment/buttons";
import { ratingSaid } from "@/features/service-fulfilment/fulfilment-words";
import type { RatingRow } from "@/features/service-fulfilment/services";
import { stayDay } from "@/lib/stay-dates";
import { Stars } from "./supplier-rows";

/** What guests said, in their own words. */
export function RatingList({ rows, acts = false }: { rows: RatingRow[]; acts?: boolean }) {
  return (
    <ul className="svc-said">
      {rows.map(({ rating: r, vendorName, serviceName }) => {
        const state = ratingSaid(r.status);
        return (
          <li key={r.id} data-off={r.status === "hidden" || undefined}>
            <Stars average={r.rating} />
            <p>{r.comment ? `“${r.comment}”` : <span>No words, only the rating.</span>}</p>
            <footer>
              <small>{[serviceName, vendorName, stayDay(r.createdAt.toISOString())].filter(Boolean).join(", ")}</small>
              {r.status !== "published" && <StateDot tone={state.tone}>{state.label}</StateDot>}
              {acts && r.status !== "hidden" && (
                <span className="quiet-acts">
                  {r.status === "published" && <FlagRatingButton id={r.id} />}
                  <HideRatingButton id={r.id} />
                </span>
              )}
            </footer>
          </li>
        );
      })}
    </ul>
  );
}

import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { HideOfferButton, RunNowButton } from "@/components/guest-journey/rule-forms";
import { OFFERS, OFFER_STATE, stateOf } from "@/components/guest-journey/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getJourneyHubStats, listGuestJourneySuggestions } from "@/features/guest-journey/services";
import { humanize } from "@/lib/display";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { Filter, HOME, JourneyHead, StayCell, photosOf } from "@/components/guest-journey/journey-parts";

export const metadata = { title: "Guest journey" };
export const dynamic = "force-dynamic";

const SHOW = [
  { key: "", label: "Guests see now", has: ["active"] },
  { key: "opened", label: "Opened", has: ["clicked", "converted"] },
  { key: "over", label: "Hidden or over", has: ["dismissed", "expired"] },
];

export default async function GuestJourneyHub({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const [{ show }, stats, all, ctx] = await Promise.all([searchParams, getJourneyHubStats(), listGuestJourneySuggestions({ limit: 300 }), getCurrentUserContext()]);
  const tab = SHOW.find((s) => s.key === show) ?? SHOW[0]!;
  const rows = all.filter((r) => tab.has.includes(r.suggestion.status)).slice(0, 60);
  const opened = all.filter((r) => ["clicked", "converted"].includes(r.suggestion.status)).length;
  const ordered = all.filter((r) => r.suggestion.status === "converted").length;
  const photos = await photosOf(rows);
  const rules = stats.activeRules + stats.pausedRules;

  return (
    <div className="work">
      <JourneyHead
        on=""
        title="Guest journey"
        lead="A pickup before arrival, breakfast during the stay, a review after it. Each offer comes at its own moment."
        actions={rules > 0 && hasPermission(ctx, "guest_journey.run") && <RunNowButton />}
      />
      {rules === 0 && all.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="Nothing is offered yet" actions={<Link className="btn btn-primary" href={`${HOME}/rules`}>Set up offers</Link>}>
          Start with two: an airport pickup a day before arrival, and a request for a review the day after leaving.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Guests see now", value: stats.activeSuggestions, sub: stats.activeSuggestions === 1 ? "offer on a stay page" : "offers on their stay pages" }}
            rest={[
              { label: "Opened", value: opened, sub: ordered > 0 ? `${ordered} led to an order` : "no orders from them yet" },
              { label: "Rules at work", value: stats.activeRules, sub: stats.pausedRules > 0 ? `${stats.pausedRules} on pause` : "none on pause" },
              { label: "Did not work", value: stats.failedRuns, sub: stats.failedRuns > 0 ? "look in the history" : `${stats.pendingRuns} wait for their time`, tone: stats.failedRuns > 0 ? "danger" : undefined },
            ]}
          />
          <WorkCard title={tab.label} count={rows.length} aside={<Filter label="Which offers" now={tab.key} options={SHOW} />}>
            {rows.length === 0 ? (
              <p className="case-none">{tab.key === "" ? "No guest has an offer right now. They appear when a rule's time comes." : "Nothing here."}</p>
            ) : (
              <ul className="stays alarms offers">
                {rows.map((r) => {
                  const s = r.suggestion;
                  const state = stateOf(OFFER_STATE, s.status);
                  return (
                    <li key={s.id}>
                      <StayCell row={r} bookingId={s.bookingId} photos={photos} />
                      <div className="said">
                        {s.title}
                        <small>
                          {[OFFERS[s.suggestionType] ?? humanize(s.suggestionType), s.suggestedFor && `from ${stayDay(baliDate(s.suggestedFor))}`].filter(Boolean).join(", ")}
                        </small>
                      </div>
                      <StateDot tone={state.tone}>{state.label}</StateDot>
                      <span className="acts">{(s.status === "active" || s.status === "clicked") && hasPermission(ctx, "guest_journey.write") && <HideOfferButton id={s.id} />}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}

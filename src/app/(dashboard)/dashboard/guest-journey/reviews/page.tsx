import { ChannelName } from "@/components/channels/channel-mark";
import { FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { AskReviewsButton } from "@/components/guest-journey/rule-forms";
import { REVIEW_STATE, stateOf } from "@/components/guest-journey/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listGuestReviewRequests } from "@/features/guest-journey/services";
import { humanize } from "@/lib/display";
import { stayMoment } from "@/lib/stay-dates";
import { JourneyHead, StayCell, photosOf } from "@/components/guest-journey/journey-parts";

export const metadata = { title: "Review requests" };
export const dynamic = "force-dynamic";

export default async function ReviewRequestsAdminPage() {
  const [rows, ctx] = await Promise.all([listGuestReviewRequests({ limit: 200 }), getCurrentUserContext()]);
  const photos = await photosOf(rows);
  const n = (...states: string[]) => rows.filter((r) => states.includes(r.request.status)).length;
  const asked = n("sent", "clicked", "completed");
  const ask = hasPermission(ctx, "review_request.write") ? <AskReviewsButton /> : null;
  return (
    <div className="work">
      <JourneyHead on="/reviews" title="Reviews" lead="Airbnb and Booking.com guests write there. Guests who booked with us write in their cabinet." actions={rows.length > 0 && ask} />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="Nobody was asked yet" actions={ask}>
          We ask guests who left in the last 14 days, once each. It also happens by itself every day.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Wrote a review", value: `${n("completed")} of ${asked}`, share: asked ? n("completed") / asked : 0, sub: "of the guests we asked" }}
            rest={[
              { label: "Opened the page", value: n("clicked", "completed"), sub: "and saw where to write" },
              { label: "Not sent yet", value: n("pending"), sub: "leave by themselves" },
              { label: "Did not work", value: n("failed"), sub: n("failed") > 0 ? "ask these guests yourself" : "all went out", tone: n("failed") > 0 ? "danger" : undefined },
            ]}
          />
          <WorkCard title="Whom we asked" count={rows.length}>
            <ul className="stays alarms offers">
              {rows.map((r) => {
                const q = r.request;
                const state = stateOf(REVIEW_STATE, q.status);
                const at = q.completedAt ?? q.clickedAt ?? q.sentAt ?? q.scheduledFor;
                return (
                  <li key={q.id}>
                    <StayCell row={r} bookingId={q.bookingId} photos={photos} />
                    <div className="said">
                      {q.channel === "internal_survey" || q.channel === "direct" ? "In the guest's cabinet" : <ChannelName channel={q.channel} name={q.channel === "booking_com" ? "Booking.com" : humanize(q.channel)} />}
                      {q.requestStage !== "initial" && <small>Asked again</small>}
                    </div>
                    <StateDot tone={state.tone}>{state.label}</StateDot>
                    <span className="acts at">{at ? stayMoment(at) : ""}</span>
                  </li>
                );
              })}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}

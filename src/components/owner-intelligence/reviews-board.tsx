import Link from "next/link";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { ChannelMark } from "@/components/channels/channel-mark";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { PickLink } from "@/components/finance/pick-link";
import { hasPermission, type CurrentUserContext } from "@/features/auth/permissions";
import { baliDate } from "@/features/availability/villa-availability";
import { replyBlock } from "@/features/owner-intelligence/review-reply";
import { getRatingsByVilla, listAdminReviews, type AdminReviewView } from "@/features/owner-intelligence/reviews-services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { isPlatformChannel, PLATFORM_CHANNELS } from "@/lib/db/schema/messaging";
import { safeQuery } from "@/lib/development/safe-query";
import { stayDay } from "@/lib/stay-dates";
import { AddReviewButton } from "./add-review";
import { monthWord } from "./condition";
import { OwnerSeesReview } from "./insight-buttons";
import { ReviewReplyForm } from "./review-reply-form";

const BASE = "/dashboard/owner-intelligence/reviews";
const SOURCE_NAMES: Record<string, string> = {
  airbnb: "Airbnb",
  booking_com: "Booking.com",
  expedia: "Expedia",
  agoda: "Agoda",
  trip_com: "Trip.com",
  vrbo: "Vrbo",
  hotels_com: "Hotels.com",
  google: "Google",
  direct: "Direct booking",
  manual: "Told us in person",
  internal_survey: "Our own survey",
};
const CATEGORY_NAMES: Record<string, string> = { clean: "Cleanliness", cleanliness: "Cleanliness", checkin: "Check-in", accuracy: "Accuracy", communication: "Communication", location: "Location", value: "Value" };
const STATUS: Record<string, { tone: Tone; words: string }> = { draft: { tone: "quiet", words: "Draft" }, hidden: { tone: "quiet", words: "Hidden" }, flagged: { tone: "danger", words: "Needs a look" } };
const nameOf = (c: string) => CATEGORY_NAMES[c] ?? c.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase());
const num = (n: number) => String(Math.round(n * 10) / 10);
const unhappy = (r: AdminReviewView) => r.sentiment === "negative" || (r.rating ?? 5) < 3.5;
/** The same colours as the score of a villa. */
const shade = (rating: number) => (rating >= 4.7 ? "excellent" : rating >= 4.2 ? "good" : rating >= 3.5 ? "watch" : "attention");

export interface ReviewFilters {
  status?: string;
  source?: string;
  villa?: string;
  unanswered?: string;
}

/** `answers`: platform reviews can be answered from here (the guest inbox is switched on). */
export async function ReviewsBoard({ organizationId, ctx, filters, answers }: { organizationId: string; ctx: CurrentUserContext; filters: ReviewFilters; answers: boolean }) {
  const status = (["draft", "published", "hidden", "flagged"] as const).find((s) => s === filters.status);
  const villaId = /^[0-9a-f-]{36}$/i.test(filters.villa ?? "") ? filters.villa : undefined;
  const source = filters.source && SOURCE_NAMES[filters.source] ? filters.source : undefined;
  const unanswered = answers && filters.unanswered === "1";
  const filtered = Boolean(villaId || source || status || unanswered);
  const [reviews, ratings, villaList] = await Promise.all([
    safeQuery("reviews.list", listAdminReviews({ status, source, villaId, unanswered, limit: 100 }), null),
    safeQuery("reviews.ratings", getRatingsByVilla(baliDate()), null),
    safeQuery("reviews.villas", listVillas(), []),
  ]);
  const photos = await getVillaHeroUrls(villaList.map((v) => v.id)).catch((): Record<string, string> => ({}));
  // One answer per villa and kind of review, not one query per card.
  const blocks = new Map<string, Promise<string | null>>();
  const blockOf = (r: AdminReviewView) => {
    const key = `${r.villaId}:${r.salesTypeId}:${r.transportAccountId}:${r.platformHidden}:${isPlatformChannel(r.source)}:${!!r.externalReviewId}`;
    if (!blocks.has(key)) blocks.set(key, replyBlock(organizationId, r));
    return blocks.get(key)!;
  };
  const cards = await Promise.all((reviews ?? []).map(async (r) => ({ r, blocked: answers && r.transportAccountId ? await blockOf(r) : null })));
  const villas = villaList.map((v) => ({ id: v.id, label: v.name ? `${v.unitCode}, ${v.name}` : `${v.unitCode}, ${v.projectName}` }));
  const villaById = new Map(villaList.map((v) => [v.id, v]));
  const canPublish = hasPermission(ctx, "guest_review.manage");
  const canDraft = hasPermission(ctx, "guest_review.write");

  const href = (part: ReviewFilters) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ villa: villaId, source, status, unanswered: unanswered ? "1" : undefined, ...part })) if (v) q.set(k, v);
    return q.size ? `${BASE}?${q}` : BASE;
  };

  const rated = ratings?.villas ?? [];
  const total = rated.reduce((n, v) => n + v.total.count, 0);
  const average = total ? rated.reduce((n, v) => n + v.total.average * v.total.count, 0) / total : null;
  const best = [...rated].sort((a, b) => b.total.average - a.total.average || b.total.count - a.total.count)[0];
  const worst = [...rated].sort((a, b) => a.total.average - b.total.average || b.total.count - a.total.count)[0];
  const waiting = (reviews ?? []).filter((r) => r.transportAccountId && !r.responseText && r.replyStatus !== "sent").length;
  const nobody = reviews?.length === 0 && !filtered && rated.length === 0;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/owner-intelligence", label: "Owner insights" }}
        title="Guest reviews"
        lead={answers ? "Answer guests and choose which reviews owners see. An answer is public on the platform." : "Choose which reviews owners see in their cabinet."}
        actions={canDraft && villas.length > 0 && <AddReviewButton villas={villas} />}
      />

      {nobody ? (
        <WorkEmpty photo="villa-pool-2" title="No reviews yet">
          {answers
            ? "Reviews from connected platforms come by themselves once guest messages are switched on for a villa on the Channels page. You can also add one by hand."
            : "Add what guests write to you or say when they leave. Owners like to read it."}
        </WorkEmpty>
      ) : (
        <>
          {!ratings && <p className="case-none">Ratings could not be loaded. Refresh the page.</p>}
          {average !== null && (
            <FigureStrip
              lead={{ label: "Rating for six months", value: average.toFixed(1), share: average / 5, sub: `out of 5, ${total} ${total === 1 ? "review" : "reviews"}` }}
              rest={[
                ...(rated.length > 1 && best && worst && best !== worst
                  ? [
                      { label: "Guests like most", value: best.villaCode ?? "Villa", sub: `${best.total.average.toFixed(1)} on average` },
                      { label: "Needs work", value: worst.villaCode ?? "Villa", sub: `${worst.total.average.toFixed(1)} on average`, tone: worst.total.average < 4.2 ? ("danger" as const) : undefined },
                    ]
                  : []),
                answers
                  ? { label: "Wait for an answer", value: String(waiting), sub: filtered ? "of those shown below" : "on the platforms", tone: waiting > 0 ? ("warn" as const) : undefined }
                  : { label: "Owners see", value: `${(reviews ?? []).filter((r) => r.ownerVisible).length} of ${reviews?.length ?? 0}`, sub: filtered ? "of those shown below" : "reviews" },
              ]}
            />
          )}

          {ratings && rated.length > 0 && (
            <WorkCard title="Rating by villa" note="Out of 5, with the number of reviews">
              <div className="nights-scroll">
                <table className="score-map">
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="sr-only">Villa</span>
                      </th>
                      {ratings.months.map((m) => (
                        <th scope="col" key={m}>
                          {monthWord(m)}
                        </th>
                      ))}
                      <th scope="col">Six months</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rated.map((v) => (
                      <tr key={v.villaId}>
                        <th scope="row">
                          <Link href={href({ villa: v.villaId })}>
                            <VillaThumb url={photos[v.villaId]} code={v.villaCode} />
                            <span>
                              {villaById.get(v.villaId)?.name ?? v.villaCode}
                              <small>{v.total.count < 3 ? "too few to judge" : v.villaCode}</small>
                            </span>
                          </Link>
                        </th>
                        {v.months.map((c, i) => (
                          <td key={ratings.months[i]} data-score={c ? shade(c.average) : undefined}>
                            {c && (
                              <>
                                {c.average.toFixed(1)}
                                <small>{c.count}</small>
                              </>
                            )}
                          </td>
                        ))}
                        <td data-score={shade(v.total.average)}>
                          {v.total.average.toFixed(1)}
                          <small>{v.total.count}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </WorkCard>
          )}

          <div className="review-filter">
            <PickLink label="Villa" value={villaId ?? ""} options={[{ value: "", label: "All villas", href: href({ villa: undefined }) }, ...villas.map((v) => ({ value: v.id, label: v.label, href: href({ villa: v.id }) }))]} />
            <PickLink
              label="Where it was written"
              value={source ?? ""}
              options={[{ value: "", label: "Written anywhere", href: href({ source: undefined }) }, ...[...PLATFORM_CHANNELS, "google", "direct", "manual", "internal_survey"].map((s) => ({ value: s, label: SOURCE_NAMES[s]!, href: href({ source: s }) }))]}
            />
            <PickLink
              label="Which reviews"
              value={status ?? ""}
              options={[
                { value: "", label: "Every review", href: href({ status: undefined }) },
                { value: "published", label: "Published", href: href({ status: "published" }) },
                { value: "hidden", label: "Hidden", href: href({ status: "hidden" }) },
                { value: "flagged", label: "Needs a look", href: href({ status: "flagged" }) },
                { value: "draft", label: "Drafts", href: href({ status: "draft" }) },
              ]}
            />
            {answers && (
              <nav className="fin-chips" aria-label="Answers">
                <Link href={href({ unanswered: unanswered ? undefined : "1" })} aria-current={unanswered ? "true" : undefined}>
                  Without an answer
                </Link>
              </nav>
            )}
            {filtered && (
              <Link href={BASE} className="btn btn-ghost">
                Clear
              </Link>
            )}
          </div>

          {!reviews && <p className="case-none">Reviews could not be loaded. Refresh the page.</p>}
          {reviews?.length === 0 && <p className="case-none">No reviews match. Clear the filters to see all.</p>}
          <ul className="reviews">
            {cards.map(({ r, blocked }) => (
              <li key={r.id} className="review" data-bad={unhappy(r) || undefined}>
                <header>
                  <ChannelMark channel={r.source === "manual" || r.source === "internal_survey" ? "direct" : r.source} name={SOURCE_NAMES[r.source]} />
                  <div>
                    <b>{r.reviewerDisplayName ?? "Guest"}</b>
                    <small>{[r.reviewerCountry, SOURCE_NAMES[r.source] ?? "Another place", r.reviewDate && stayDay(String(r.reviewDate))].filter(Boolean).join(", ")}</small>
                  </div>
                  {r.rating !== null && (
                    <span className="n" title={r.transportAccountId ? `${num(r.rating * 2)} of 10 on the platform` : "Out of 5"}>
                      {r.rating.toFixed(1)}
                    </span>
                  )}
                </header>
                <p data-none={!r.text || undefined}>{r.text || "The guest left no words."}</p>
                {r.scores.length > 0 && (
                  <dl className="parts">
                    {r.scores.map((s) => (
                      <div key={s.category}>
                        <dt>{nameOf(s.category)}</dt>
                        <dd>{num(s.score)} of 10</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {answers && r.transportAccountId ? (
                  <ReviewReplyForm
                    reviewId={r.id}
                    platform={SOURCE_NAMES[r.source] ?? r.source}
                    status={r.responseText ? "sent" : r.replyStatus}
                    sentText={r.responseText}
                    draft={r.replyDraft}
                    error={r.replyError}
                    blocked={blocked}
                    canDraft={canDraft}
                    canPublish={canPublish}
                  />
                ) : (
                  r.responseText && (
                    <div className="answer">
                      <b>Our answer</b>
                      {r.responseText}
                    </div>
                  )
                )}
                <footer>
                  <span className="where">
                    {r.villaId && <Link href={`/dashboard/villas/${r.villaId}`}>{villaById.get(r.villaId)?.name ?? r.villaCode ?? "The villa"}</Link>}
                    {r.bookingId && <Link href={`/dashboard/bookings/${r.bookingId}`}>The booking</Link>}
                    {STATUS[r.status] && <StateDot tone={STATUS[r.status]!.tone}>{STATUS[r.status]!.words}</StateDot>}
                    {r.platformHidden && <StateDot tone="warn">The platform shows it after you review the guest</StateDot>}
                  </span>
                  {canPublish ? <OwnerSeesReview id={r.id} shown={r.ownerVisible} /> : <small>{r.ownerVisible ? "The owner sees it" : "The owner does not see it"}</small>}
                </footer>
              </li>
            ))}
          </ul>
        </>
      )}

      {hasPermission(ctx, "channels.write") && (
        <p className="review-switch">
          {answers ? (
            <ToolSwitch tool="guestInbox" on={false} label="Go back to the previous guest inbox" />
          ) : (
            <>
              <span>Want to answer platform reviews from here? This also opens the new guest inbox for your whole team.</span>
              <ToolSwitch tool="guestInbox" on label="Switch it on" />
            </>
          )}
        </p>
      )}
    </div>
  );
}

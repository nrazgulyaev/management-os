import { humanize, showDate } from "@/lib/display";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { listAdminReviews, getRatingsByVilla, type AdminReviewView } from "@/features/owner-intelligence/reviews-services";
import { replyBlock } from "@/features/owner-intelligence/review-reply";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/features/availability/villa-availability";
import { hasPermission, type CurrentUserContext } from "@/features/auth/permissions";
import { safeQuery } from "@/lib/development/safe-query";
import { isPlatformChannel, PLATFORM_CHANNELS } from "@/lib/db/schema/messaging";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { HideReviewButton, PublishReviewButton } from "./snapshot-buttons";
import { ManualReviewAddButton } from "./manual-review-add-button";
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
  direct: "Direct",
  manual: "Added by hand",
  internal_survey: "Survey",
};
const CATEGORY_NAMES: Record<string, string> = { clean: "Cleanliness", cleanliness: "Cleanliness", checkin: "Check-in", accuracy: "Accuracy", communication: "Communication", location: "Location", value: "Value" };
const nameOf = (c: string) => CATEGORY_NAMES[c] ?? c.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase());
const num = (n: number) => String(Math.round(n * 10) / 10);
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

export interface ReviewFilters {
  status?: string;
  source?: string;
  villa?: string;
  unanswered?: string;
}

export async function ReviewsBoard({ organizationId, ctx, filters }: { organizationId: string; ctx: CurrentUserContext; filters: ReviewFilters }) {
  const status = (["draft", "published", "hidden", "flagged"] as const).find((s) => s === filters.status);
  const villaId = /^[0-9a-f-]{36}$/i.test(filters.villa ?? "") ? filters.villa : undefined;
  const source = filters.source && SOURCE_NAMES[filters.source] ? filters.source : undefined;
  const unanswered = filters.unanswered === "1";
  const [reviews, ratings, villaList] = await Promise.all([
    safeQuery("reviews.list", listAdminReviews({ status, source, villaId, unanswered, limit: 100 }), null),
    safeQuery("reviews.ratings", getRatingsByVilla(baliDate()), null),
    safeQuery("reviews.villas", listVillas(), []),
  ]);
  // One answer per villa and kind of review, not one query per card.
  const blocks = new Map<string, Promise<string | null>>();
  const blockOf = (r: AdminReviewView) => {
    const key = `${r.villaId}:${r.transportAccountId}:${r.platformHidden}:${isPlatformChannel(r.source)}:${!!r.externalReviewId}`;
    if (!blocks.has(key)) blocks.set(key, replyBlock(organizationId, r));
    return blocks.get(key)!;
  };
  const cards = await Promise.all((reviews ?? []).map(async (r) => ({ r, blocked: r.transportAccountId ? await blockOf(r) : null })));
  const villaOptions = villaList.map((v) => ({ id: v.id, label: v.name ? `${v.unitCode} · ${v.name} (${v.projectName})` : `${v.unitCode} (${v.projectName})` }));
  const canPublish = hasPermission(ctx, "guest_review.manage");
  const canDraft = hasPermission(ctx, "guest_review.write");

  return (
    <div className="flex flex-col gap-8">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/owner-intelligence">Owner intelligence</Link> / <span>Reviews</span>
          </div>
          <h1>Guest reviews</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">Answer platform reviews and choose which reviews owners see. A reply is public on the platform.</p>
        </div>
        <div className="actions">
          <ManualReviewAddButton villas={villaOptions} />
        </div>
      </div>

      <section>
        <h2 className="section-title">Rating by villa, out of 5 (number of reviews)</h2>
        <Card padding="none" overflowHidden>
          {!ratings || ratings.villas.length === 0 ? (
            <p className="p-4 text-sm text-ink-3">{ratings ? "No rated reviews in the last six months." : "Ratings could not be loaded. Refresh the page."}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Villa</th>
                    {ratings.months.map((m) => (
                      <th scope="col" className="num" key={m}>
                        {monthName(m)}
                      </th>
                    ))}
                    <th scope="col" className="num">
                      6 months
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ratings.villas.map((v) => (
                    <tr key={v.villaId}>
                      <th scope="row">{v.villaCode}</th>
                      {v.months.map((c, i) => (
                        <td className="num mono" key={ratings.months[i]}>
                          {c ? `${c.average.toFixed(1)} (${c.count})` : "—"}
                        </td>
                      ))}
                      <td className="num mono">
                        {v.total.average.toFixed(1)} ({v.total.count})
                        {v.total.count < 3 && <span className="block text-[11px] text-ink-3">too few to judge</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </section>

      <section className="flex flex-col gap-4">
        <form method="get" action={BASE} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-ink-3">
            Villa
            <select name="villa" defaultValue={villaId ?? ""} className="select min-h-11 max-w-[260px]">
              <option value="">All villas</option>
              {villaOptions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-3">
            Platform
            <select name="source" defaultValue={source ?? ""} className="select min-h-11">
              <option value="">All sources</option>
              {[...PLATFORM_CHANNELS, "google", "direct", "manual"].map((s) => (
                <option key={s} value={s}>
                  {SOURCE_NAMES[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-3">
            Status
            <select name="status" defaultValue={status ?? ""} className="select min-h-11">
              <option value="">Any status</option>
              <option value="published">Published</option>
              <option value="hidden">Hidden</option>
              <option value="flagged">Flagged</option>
              <option value="draft">Draft</option>
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="unanswered" value="1" defaultChecked={unanswered} />
            Unanswered only
          </label>
          <button type="submit" className="btn btn-secondary btn-sm min-h-11">
            Show
          </button>
        </form>

        {!reviews && <p className="text-sm text-danger">Reviews could not be loaded. Refresh the page.</p>}
        {reviews?.length === 0 && (
          <Card padding="default">
            <p className="text-sm text-ink-3">
              {villaId || source || status || unanswered
                ? "No reviews match. Clear the filters to see all."
                : "No reviews yet. Reviews from connected platforms appear here by themselves once guest messages are switched on for a villa on the Channels page. You can also add one by hand."}
            </p>
          </Card>
        )}

        {cards.map(({ r, blocked }) => (
          <Card padding="default" key={r.id}>
            <article className="flex flex-col gap-3 min-w-0">
              <header className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-sm">
                  <span className="font-medium">{r.reviewerDisplayName ?? "Guest"}</span>
                  <span className="text-ink-3">
                    {" "}
                    · {SOURCE_NAMES[r.source] ?? r.source} · {showDate(r.reviewDate)}
                  </span>
                </div>
                <div className="mono text-sm">
                  {r.rating === null ? "No rating" : `${num(r.rating)} of 5`}
                  {r.rating !== null && r.transportAccountId && <span className="text-ink-3"> ({num(r.rating * 2)} of 10 on the platform)</span>}
                </div>
              </header>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                {r.villaId ? (
                  <Link className="underline inline-flex min-h-11 items-center" href={`/dashboard/villas/${r.villaId}`}>
                    Villa {r.villaCode}
                  </Link>
                ) : (
                  <span className="text-ink-3">No villa</span>
                )}
                {r.bookingId && (
                  <Link className="underline inline-flex min-h-11 items-center" href={`/dashboard/bookings/${r.bookingId}`}>
                    Booking
                  </Link>
                )}
                {r.platformHidden && <HandoffBadge tone="warn">Hidden by the platform until you review the guest</HandoffBadge>}
                {r.status !== "published" && <HandoffBadge tone="soft">{humanize(r.status)}</HandoffBadge>}
                {!r.ownerVisible && <span className="text-ink-3">Not shown to the owner</span>}
              </div>
              <p className="text-sm whitespace-pre-line break-words">{r.text || <span className="text-ink-3">No text.</span>}</p>
              {r.scores.length > 0 && (
                <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
                  {r.scores.map((s) => (
                    <div key={s.category} className="flex gap-1.5">
                      <dt className="text-ink-3">{nameOf(s.category)}</dt>
                      <dd className="mono">{num(s.score)}/10</dd>
                    </div>
                  ))}
                </dl>
              )}
              {r.transportAccountId && (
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
              )}
              {!r.transportAccountId && r.responseText && <p className="text-[13px] text-ink-2 whitespace-pre-line">Reply: {r.responseText}</p>}
              <div className="flex justify-end">{r.ownerVisible ? <HideReviewButton id={r.id} /> : <PublishReviewButton id={r.id} />}</div>
            </article>
          </Card>
        ))}
      </section>

      {hasPermission(ctx, "channels.write") && (
        <p className="flex flex-wrap items-center gap-3 text-[13px] text-ink-tertiary">
          <ToolSwitch tool="guestInbox" on={false} label="Use the previous reviews and inbox" />
        </p>
      )}
    </div>
  );
}

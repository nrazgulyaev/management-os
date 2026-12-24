import { notFound } from "next/navigation";
import Link from "next/link";
import { Heart } from "lucide-react";
import { Photo } from "@/components/booking-site/photo";
import { ShareButton } from "@/components/booking-site/share-button";
import { SiteShell } from "@/components/booking-site/site-shell";
import { CommentForm, TripForm, TripPulse } from "@/components/booking-site/trip-client";
import { baliDate } from "@/features/availability/villa-availability";
import { siteText } from "@/features/booking-site/i18n";
import { siteBrand, siteMetadata } from "@/features/booking-site/page-helpers";
import { formatDay, formatMoment, formatMoney, nightsBetween, stayProblem } from "@/features/booking-site/pure";
import { fits, getPublicSite, loadVillas, quoteVillas, siteLang } from "@/features/booking-site/services";
import { changeStayAction, commentAction, deleteCommentAction, deleteTripAction, joinTripAction, likeVillaAction, removeVillaAction } from "@/features/booking-site/trip-actions";
import { tripText } from "@/features/booking-site/trip-text";
import { currentMember, findTrip, loadTripBoard, tripPath } from "@/features/booking-site/trips";
import { byLikes, perPerson, TRIP_LIMITS } from "@/features/booking-site/trips-pure";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ site: string; token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function load(params: Props["params"]) {
  const { site: slug, token } = await params;
  const site = await getPublicSite(slug);
  const trip = site ? await findTrip(site.organizationId, token) : null;
  return site && trip ? { site, trip, token } : null;
}

export async function generateMetadata({ params, searchParams }: Props) {
  const data = await load(params);
  if (!data) return { robots: { index: false } };
  const { site, trip, token } = data;
  const lang = siteLang(site, (await searchParams).lang);
  const board = await loadTripBoard(trip.id);
  const villas = await loadVillas(site.organizationId, board.villas.map((v) => v.villaId).filter((id) => site.villaIds.includes(id)));
  return siteMetadata(site, lang, tripPath(site.slug, token), {
    title: `${trip.title} · ${site.title}`,
    cardTitle: trip.title,
    description: tripText(lang).cardText,
    image: villas.find((v) => v.photos.length > 0)?.photos[0].url,
    neverIndex: true,
  });
}

export default async function TripPage({ params, searchParams }: Props) {
  const data = await load(params);
  if (!data) notFound();
  const { site, trip, token } = data;
  const lang = siteLang(site, (await searchParams).lang);
  const t = tripText(lang);
  const s = siteText(lang);
  const path = tripPath(site.slug, token);
  const [me, board] = await Promise.all([currentMember(trip.id), loadTripBoard(trip.id)]);
  // A villa the company took off its site leaves the trip too.
  const added = board.villas.filter((v) => site.villaIds.includes(v.villaId));
  const known = new Map((await loadVillas(site.organizationId, added.map((v) => v.villaId))).map((v) => [v.id, v]));
  const stay = trip.checkIn && trip.checkOut && !stayProblem(trip.checkIn, trip.checkOut, baliDate()) ? { checkIn: trip.checkIn, checkOut: trip.checkOut } : null;
  const quotes = stay ? await quoteVillas(site.organizationId, [...known.values()], stay.checkIn, stay.checkOut) : null;
  const names = new Map(board.members.map((m) => [m.id, m.name]));

  const cards = byLikes(
    added.flatMap((v) => {
      const villa = known.get(v.villaId);
      if (!villa) return [];
      const likedBy = board.likes.filter((l) => l.villaId === villa.id).map((l) => l.memberId);
      const quote = quotes?.get(villa.id);
      return [{ villa, addedBy: v.addedBy, likedBy, likes: likedBy.length, price: quote?.available && quote.totalMinor > 0n ? quote : null }];
    }),
  );
  const general = board.comments.filter((c) => c.villaId === null);
  const stayQuery = `${stay ? `in=${stay.checkIn}&out=${stay.checkOut}&` : ""}guests=${trip.guests}&lang=${lang}`;
  const hidden = { slug: site.slug, token };
  const Hidden = ({ more = {} }: { more?: Record<string, string> }) => Object.entries({ ...hidden, ...more }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);

  const Comments = ({ list }: { list: typeof board.comments }) =>
    list.length === 0 ? null : (
      <ul className="flex flex-col gap-3">
        {list.map((c) => (
          <li key={c.id} className="flex flex-col gap-0.5 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium break-words">{names.get(c.memberId)}</span>
              <time dateTime={c.createdAt.toISOString()} className="text-xs text-ink-tertiary">
                {formatMoment(c.createdAt, lang)}
              </time>
              {me && (me.isOwner || me.id === c.memberId) && (
                <TripForm action={deleteCommentAction} lang={lang}>
                  <Hidden more={{ commentId: c.id }} />
                  <button type="submit" className="-my-3 min-h-11 px-2 text-xs text-ink-tertiary underline">
                    {t.deleteComment}
                  </button>
                </TripForm>
              )}
            </div>
            <p dir="auto" className="whitespace-pre-line break-words text-ink-secondary">
              {c.body}
            </p>
          </li>
        ))}
      </ul>
    );

  return (
    <SiteShell brand={await siteBrand(site)} name={site.title} homeHref={`/book/${site.slug}?${stayQuery}`} lang={lang} langHref={(l) => `${path}?lang=${l}`} contact={{ email: site.contactEmail, phone: site.contactPhone, whatsapp: site.contactWhatsapp }}>
      <TripPulse token={token} at={trip.updatedAt.toISOString()} />
      {site.preview && <p className="mb-4 rounded-xl border border-warning bg-surface px-4 py-3 text-sm">{s.villa.preview}</p>}
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-3">
          <h1 className="text-display text-3xl font-medium break-words">{trip.title}</h1>
          <p className="text-sm text-ink-secondary break-words">{t.people(board.members.map((m) => (m.id === me?.id ? `${m.name} (${t.you})` : m.name)).join(", "))}</p>
          <ShareButton path={`${path}?lang=${lang}`} title={trip.title} text={t.inviteText(trip.title)} label={t.invite} lang={lang} className={`btn btn-lg w-full ${me ? "btn-accent" : "btn-secondary"}`} />
        </header>

        {!me && (
          <section className="flex flex-col gap-3 rounded-2xl border border-line-soft bg-surface p-4">
            <h2 className="text-display text-xl font-medium">{t.join.title}</h2>
            <p className="text-sm text-ink-secondary">{t.join.body}</p>
            <TripForm action={joinTripAction} lang={lang} className="flex flex-wrap items-end gap-2">
              <Hidden />
              <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-xs text-ink-tertiary">
                {t.start.name}
                <input name="name" required maxLength={TRIP_LIMITS.name} autoComplete="given-name" className="input w-full !text-base" />
              </label>
              <button type="submit" className="btn btn-accent min-h-11">
                {t.join.go}
              </button>
            </TripForm>
          </section>
        )}

        <section className="flex flex-col gap-2">
          <h2 className="text-sm text-ink-tertiary">{t.dates}</h2>
          <p>
            {trip.checkIn && trip.checkOut ? `${formatDay(trip.checkIn, lang)} → ${formatDay(trip.checkOut, lang)} · ${s.villa.nightsLine(nightsBetween(trip.checkIn, trip.checkOut))} · ` : ""}
            {t.guests(trip.guests)}
          </p>
          {!trip.checkIn && <p className="text-sm text-ink-secondary">{t.noDates}</p>}
          {me && (
            <details key={`${trip.checkIn}|${trip.checkOut}|${trip.guests}`}>
              <summary className="cursor-pointer py-2 text-sm underline">{t.change}</summary>
              <TripForm action={changeStayAction} lang={lang} className="mt-2 grid grid-cols-2 gap-3 rounded-2xl border border-line-soft bg-surface p-4">
                <Hidden />
                <label className="col-span-2 flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary sm:col-span-1">
                  {s.search.checkIn}
                  <input type="date" name="in" min={baliDate()} defaultValue={trip.checkIn ?? ""} className="input w-full min-w-0 !text-base" />
                </label>
                <label className="col-span-2 flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary sm:col-span-1">
                  {s.search.checkOut}
                  <input type="date" name="out" min={baliDate()} defaultValue={trip.checkOut ?? ""} className="input w-full min-w-0 !text-base" />
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary">
                  {s.search.guests}
                  <input type="number" name="guests" min={1} max={50} defaultValue={trip.guests} className="input w-full min-w-0 !text-base" />
                </label>
                <button type="submit" className="btn btn-secondary min-h-11 justify-center self-end">
                  {t.save}
                </button>
              </TripForm>
            </details>
          )}
        </section>

        {cards.length === 0 && <p className="text-ink-secondary">{t.noVillas}</p>}
        <ul className="flex flex-col gap-6">
          {cards.map(({ villa, addedBy, likedBy, likes, price }, i) => {
            const mine = me !== null && likedBy.includes(me.id);
            const share = price ? perPerson(price.totalMinor, trip.guests) : null;
            const comments = board.comments.filter((c) => c.villaId === villa.id);
            const href = `/book/${site.slug}/villa/${villa.id}?${stayQuery}`;
            return (
              <li key={villa.id} className="flex flex-col overflow-hidden rounded-2xl border border-line-soft bg-surface">
                <Link href={href} className="relative block aspect-[3/2] bg-muted">
                  {villa.photos[0] ? (
                    <Photo url={villa.photos[0].url} alt={villa.name} sizes="(min-width: 640px) 640px, 100vw" priority={i === 0} />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center text-sm text-ink-tertiary">{s.search.noPhoto}</span>
                  )}
                </Link>
                <div className="flex flex-col gap-4 p-4">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-display text-xl min-w-0 font-medium break-words">
                        <Link href={href} className="hover:text-accent">
                          {villa.name}
                        </Link>
                      </h2>
                      {me && (me.isOwner || addedBy === me.id) && (
                        <TripForm action={removeVillaAction} lang={lang}>
                          <Hidden more={{ villaId: villa.id }} />
                          <button type="submit" aria-label={`${t.remove}: ${villa.name}`} className="-my-2 min-h-11 px-2 text-xs text-ink-tertiary underline">
                            {t.remove}
                          </button>
                        </TripForm>
                      )}
                    </div>
                    <p className="text-sm text-ink-tertiary break-words">
                      {[villa.bedrooms > 0 ? s.search.bedrooms(villa.bedrooms) : null, villa.maxGuests ? s.search.upTo(villa.maxGuests) : null, villa.location].filter(Boolean).join(" · ")}
                    </p>
                    {!fits(villa, trip.guests) ? (
                      <p className="text-sm text-danger">{t.tooSmall(villa.maxGuests!)}</p>
                    ) : price ? (
                      <p>
                        <span className="text-lg font-medium">{formatMoney(price.totalMinor, price.currency, lang)}</span>
                        {share !== null && <span className="block text-sm text-ink-tertiary">{t.perPerson(formatMoney(share, price.currency, lang))}</span>}
                      </p>
                    ) : (
                      stay && <p className="text-sm text-danger">{t.notFree}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {me && (
                      <TripForm action={likeVillaAction} lang={lang}>
                        <Hidden more={{ villaId: villa.id, like: mine ? "0" : "1" }} />
                        <button type="submit" aria-pressed={mine} aria-label={`${t.like}: ${villa.name}`} className={`btn btn-sm min-h-11 ${mine ? "btn-accent" : "btn-secondary"}`}>
                          <Heart aria-hidden className="h-4 w-4" fill={mine ? "currentColor" : "none"} />
                          {mine ? t.liked : t.like}
                        </button>
                      </TripForm>
                    )}
                    <Link href={href} className="btn btn-ghost btn-sm min-h-11">
                      {t.open}
                    </Link>
                  </div>
                  {likes > 0 && (
                    <p className="text-sm text-ink-secondary break-words">
                      {t.likeCount(likes)} ({likedBy.map((m) => names.get(m)).join(", ")})
                    </p>
                  )}
                  <Comments list={comments} />
                  {me && <CommentForm action={commentAction} lang={lang} label={t.commentVilla(villa.name)} hidden={{ ...hidden, villaId: villa.id }} />}
                </div>
              </li>
            );
          })}
        </ul>
        {me && cards.length < TRIP_LIMITS.villas && (
          <div className="flex flex-col gap-1">
            <Link href={`/book/${site.slug}?${stayQuery}`} className="btn btn-secondary btn-lg w-full justify-center">
              {t.addMore}
            </Link>
            <p className="text-center text-xs text-ink-tertiary">{t.addHint}</p>
          </div>
        )}

        <section className="flex flex-col gap-4">
          <h2 className="text-display text-xl font-medium">{t.general}</h2>
          {general.length === 0 && <p className="text-sm text-ink-tertiary">{t.noComments}</p>}
          <Comments list={general} />
          {me && <CommentForm action={commentAction} lang={lang} label={t.comment} hidden={hidden} />}
        </section>

        <footer className="flex flex-col gap-3 text-xs text-ink-tertiary">
          <p>{t.privacy(formatDay(trip.expiresAt.toISOString().slice(0, 10), lang))}</p>
          {me?.isOwner && (
            <details>
              <summary className="cursor-pointer py-2 underline">{t.deleteTrip}</summary>
              <TripForm action={deleteTripAction} lang={lang} className="mt-2 flex flex-col items-start gap-2">
                <Hidden more={{ lang }} />
                <p>{t.deleteTripSure}</p>
                <button type="submit" className="btn btn-secondary btn-sm min-h-11 text-danger">
                  {t.deleteTripYes}
                </button>
              </TripForm>
            </details>
          )}
        </footer>
      </div>
    </SiteShell>
  );
}

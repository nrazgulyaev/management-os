import { notFound, permanentRedirect } from "next/navigation";
import { headers } from "next/headers";
import Link from "next/link";
import { ActionBar, SiteShell } from "@/components/booking-site/site-shell";
import { Photo } from "@/components/booking-site/photo";
import { ShareButton } from "@/components/booking-site/share-button";
import { CancelLine } from "@/components/booking-site/hold-shell";
import { StayCalendar } from "@/components/booking-site/calendar";
import { requireDb } from "@/lib/db/client";
import { baliDate } from "@/features/availability/villa-availability";
import { bookStayAction } from "@/features/booking-site/guest-actions";
import { couponAttemptAllowed } from "@/features/booking-site/hold";
import { listingOf } from "@/features/booking-site/pools";
import { siteText } from "@/features/booking-site/i18n";
import { first, jsonLd, langUrl, siteBrand, siteMetadata } from "@/features/booking-site/page-helpers";
import { formatDay, formatMoney, isIsoDate, stayProblem, stayTerms, type CouponProblem } from "@/features/booking-site/pure";
import { applyCoupon, findCoupon, fits, getPublicSite, leastFree, loadVillas, normalizeCode, poolsOf, payPreview, quoteVillas, siteLang } from "@/features/booking-site/services";
import { tripText } from "@/features/booking-site/trip-text";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ site: string; villaId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function load(props: Props) {
  const { site: slug, villaId } = await props.params;
  const site = await getPublicSite(slug);
  if (!site) return null;
  // An old link to a villa that is now sold as a pool opens the pool.
  const listing = listingOf(await poolsOf(site.organizationId), villaId);
  if (!site.villaIds.includes(listing)) return null;
  if (listing !== villaId) {
    const q = Object.entries(await props.searchParams).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : []));
    permanentRedirect(`/book/${site.slug}/villa/${listing}?${new URLSearchParams(q)}`);
  }
  const [villa] = await loadVillas(site.organizationId, [villaId]);
  return villa ? { site, villa } : null;
}

export async function generateMetadata(props: Props) {
  const data = await load(props);
  if (!data) return { robots: { index: false } };
  const { site, villa } = data;
  const lang = siteLang(site, (await props.searchParams).lang);
  return siteMetadata(site, lang, `/book/${site.slug}/villa/${villa.id}`, {
    title: `${villa.name} · ${site.title}`,
    cardTitle: villa.name,
    description: villa.summary || villa.description,
    image: villa.photos[0]?.url,
  });
}

const monthOf = (iso: string, plus: number) => {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + plus);
  return d.toISOString().slice(0, 7);
};

/** Two to four photos: the last ones are wide, so the block beside the big photo has no hole. */
const wideTile = (i: number, count: number) => count === 2 || count === 3 || (count === 4 && i === 3);

export default async function SiteVillaPage(props: Props) {
  const data = await load(props);
  if (!data) notFound();
  const { site, villa } = data;
  const sp = await props.searchParams;
  const lang = siteLang(site, sp.lang);
  const t = siteText(lang);
  const today = baliDate();
  const inRaw = first(sp.in);
  const outRaw = first(sp.out);
  const checkIn = isIsoDate(inRaw) && inRaw >= today ? inRaw : null;
  const checkOut = checkIn && isIsoDate(outRaw) && outRaw > checkIn ? outRaw : null;
  const guests = Math.min(50, Math.max(1, Number(first(sp.guests)) || 2));
  const code = normalizeCode(first(sp.coupon));
  const path = `/book/${site.slug}/villa/${villa.id}`;

  // Two months of the calendar, from the asked month or the arrival day.
  const asked = first(sp.m);
  let month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : (checkIn ?? today).slice(0, 7);
  if (month < today.slice(0, 7) || month > monthOf(today, 17)) month = today.slice(0, 7);
  const months = [month, monthOf(month, 1)];
  const from = checkIn && checkIn < `${month}-01` && !checkOut ? checkIn : `${month}-01`;
  const window = (await quoteVillas(site.organizationId, [villa], from, `${monthOf(month, 2)}-01`, { ignoreStayLimits: true, window: true })).get(villa.id);
  const nights = (window?.nightly ?? []).map((n) => ({ date: n.date, free: n.available && n.date >= today, priceMinor: n.finalRateMinor }));

  // The stay the guest picked, with every rule applied.
  const problem = checkIn && checkOut ? stayProblem(checkIn, checkOut, today) : null;
  const quote = checkIn && checkOut && !problem ? (await quoteVillas(site.organizationId, [villa], checkIn, checkOut)).get(villa.id) : undefined;
  const tooMany = !fits(villa, guests);
  const stay = quote?.available && quote.totalMinor > 0n && !tooMany ? quote : null;

  let discount = 0n;
  let couponProblem: CouponProblem | "slow" | null = null;
  if (stay && code) {
    if (!(await couponAttemptAllowed((await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null))) couponProblem = "slow";
    else {
      const d = await applyCoupon(requireDb(), await findCoupon(site.organizationId, code), { checkIn: checkIn!, checkOut: checkOut!, villaId: villa.id, currency: stay.currency, totalMinor: stay.totalMinor });
      if ("problem" in d) couponProblem = d.problem;
      else discount = d.discountMinor;
    }
  }
  const total = stay ? stay.totalMinor - discount : 0n;
  const pay = stay ? await payPreview(site.organizationId, total, stay.currency) : null;
  const terms = stay ? stayTerms({ ...villa, balanceDueDays: site.balanceDueDays }, checkIn!, today) : null;
  const money = (m: bigint) => formatMoney(m, stay!.currency, lang);

  const why = problem
    ? t.problem[problem]
    : tooMany
      ? t.villa.tooMany(villa.maxGuests!)
      : quote && !stay
        ? quote.reason === "min_los"
          ? t.villa.minStay(quote.requiredMinLos ?? 1)
          : quote.reason === "closed_to_arrival"
            ? t.villa.closedArrival
            : quote.reason === "closed_to_departure"
              ? t.villa.closedDeparture
              : quote.available
                ? t.villa.noPrice
                : quote.split
                  ? t.villa.split
                  : t.villa.unavailable
        : quote === null
          ? t.villa.noPrice
          : null;

  const actionProblem = first(sp.problem);
  const actionMessage = actionProblem
    ? actionProblem.startsWith("coupon_")
      ? t.coupon[actionProblem.slice(7) as CouponProblem]
      : (t.book[actionProblem as keyof typeof t.book] ?? t.book.failed)
    : null;

  const query = (over: Record<string, string | null>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ in: checkIn, out: checkOut, guests: String(guests), coupon: code, m: asked, lang, ...over })) if (v) q.set(k, v);
    return `${path}?${q}`;
  };
  const home = `/book/${site.slug}?${checkIn && checkOut ? `in=${checkIn}&out=${checkOut}&guests=${guests}&` : ""}lang=${lang}`;
  // The dates travel with the link; a discount code stays with the person who has it.
  const shared = new URLSearchParams({ ...(checkIn && checkOut ? { in: checkIn, out: checkOut } : {}), guests: String(guests), lang });
  const canBook = stay && !couponProblem && !site.preview;

  return (
    <SiteShell wide brand={await siteBrand(site)} name={site.title} homeHref={home} lang={lang} langHref={(l) => query({ lang: l })} contact={{ email: site.contactEmail, phone: site.contactPhone, whatsapp: site.contactWhatsapp }}>
      {site.preview && <p className="mb-4 rounded-xl border border-warning bg-surface px-4 py-3 text-sm">{t.villa.preview}</p>}
      {!site.preview && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={jsonLd({
            "@context": "https://schema.org",
            "@type": "VacationRental",
            name: villa.name,
            url: langUrl(path, site, lang),
            identifier: villa.id,
            description: villa.description || villa.summary || undefined,
            image: villa.photos.length > 0 ? villa.photos.map((p) => p.url) : undefined,
            checkinTime: villa.checkInFrom ?? undefined,
            checkoutTime: villa.checkOutUntil ?? undefined,
            containsPlace: {
              "@type": "Accommodation",
              numberOfBedrooms: villa.bedrooms || undefined,
              occupancy: villa.maxGuests ? { "@type": "QuantitativeValue", maxValue: villa.maxGuests } : undefined,
              amenityFeature: villa.amenities.map((a) => ({ "@type": "LocationFeatureSpecification", name: a, value: true })),
            },
          })}
        />
      )}
      <div className="flex flex-col gap-6">
        <Link href={home} className="text-sm text-ink-tertiary hover:text-ink">
          ← {t.villa.back}
        </Link>
        <header className="flex flex-col gap-1">
          <h1 className="text-display text-3xl md:text-4xl font-medium break-words">{villa.name}</h1>
          <p className="text-sm text-ink-tertiary break-words">
            {[villa.bedrooms > 0 ? t.search.bedrooms(villa.bedrooms) : null, villa.maxGuests ? t.search.upTo(villa.maxGuests) : null, villa.sameVillas > 1 ? t.search.sameVillas(villa.sameVillas) : null, villa.location].filter(Boolean).join(" · ")}
          </p>
          {villa.sameVillas > 1 && <p className="max-w-[640px] pt-1 text-sm text-ink-secondary">{t.villa.poolNote}</p>}
          <div className="not-framed flex flex-wrap items-start gap-2 pt-2">
            {!site.preview && <ShareButton path={`${path}?${shared}`} title={villa.name} lang={lang} />}
            <Link href={`/book/${site.slug}/together?villa=${villa.id}&${shared}`} rel="nofollow" className="btn btn-secondary btn-sm min-h-11">
              {tripText(lang).together}
            </Link>
          </div>
        </header>

        {villa.photos.length > 0 ? (
          <div className="flex snap-x snap-mandatory gap-2 overflow-x-auto rounded-2xl md:grid md:grid-cols-4 md:overflow-visible">
            {villa.photos.slice(0, 12).map((p, i, all) => (
              <div key={p.url} className={`relative aspect-[4/3] w-[88%] shrink-0 snap-center overflow-hidden rounded-2xl bg-muted md:w-auto ${all.length === 1 ? "!w-full md:col-span-4 md:aspect-[21/9]" : i === 0 ? "md:col-span-2 md:row-span-2" : wideTile(i, all.length) ? "md:col-span-2 md:aspect-auto md:min-h-48" : ""}`}>
                <Photo url={p.url} alt={p.caption || villa.name} sizes={all.length === 1 ? "(min-width: 768px) 1048px, 100vw" : i === 0 ? "(min-width: 768px) 540px, 90vw" : "(min-width: 768px) 270px, 90vw"} priority={i === 0} />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex aspect-[16/6] items-center justify-center rounded-2xl bg-muted text-sm text-ink-tertiary">{t.search.noPhoto}</div>
        )}

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
          <div className="flex min-w-0 flex-col gap-8">
            {(villa.summary || villa.description) && (
              <section className="flex flex-col gap-2">
                <h2 className="text-display text-xl font-medium">{t.villa.about}</h2>
                {villa.summary && <p className="text-ink">{villa.summary}</p>}
                {villa.description && <p className="whitespace-pre-line break-words text-ink-secondary">{villa.description}</p>}
              </section>
            )}
            {villa.amenities.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="text-display text-xl font-medium">{t.villa.amenities}</h2>
                <ul className="flex flex-wrap gap-2">
                  {villa.amenities.map((a) => (
                    <li key={a} className="rounded-full border border-line-soft bg-surface px-3 py-1 text-sm break-words">
                      {a}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {villa.beds.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="text-display text-xl font-medium">{t.villa.beds}</h2>
                <ul className="text-sm text-ink-secondary">
                  {villa.beds.map((b, i) => (
                    <li key={i}>
                      {b.room}: {b.count} × {b.type}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="flex flex-col gap-2">
              <h2 className="text-display text-xl font-medium">{t.villa.rules}</h2>
              <ul className="text-sm text-ink-secondary">
                {villa.checkInFrom && <li>{t.villa.checkInFrom(villa.checkInFrom)}</li>}
                {villa.checkOutUntil && <li>{t.villa.checkOutUntil(villa.checkOutUntil)}</li>}
              </ul>
              {villa.houseRules && <p className="whitespace-pre-line break-words text-sm text-ink-secondary">{villa.houseRules}</p>}
              <p className="text-sm text-ink-secondary">
                {t.villa.cancellation}: {villa.cancellationPolicy ? `${t.villa.policy[villa.cancellationPolicy]}. ` : ""}
                {villa.cancellationPolicy !== "non_refundable" && (villa.freeCancelDays === null ? t.villa.askPolicy : t.villa.freeCancelDays(villa.freeCancelDays))}
              </p>
            </section>
            <section id="dates" className="flex scroll-mt-4 flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-display text-xl font-medium">{t.villa.calendar}</h2>
                <div className="flex gap-1">
                  {month > today.slice(0, 7) && (
                    <Link href={query({ m: monthOf(month, -1) })} scroll={false} rel="nofollow" className="btn btn-ghost btn-sm">
                      ← {t.villa.earlier}
                    </Link>
                  )}
                  <Link href={query({ m: monthOf(month, 1) })} scroll={false} rel="nofollow" className="btn btn-ghost btn-sm">
                    {t.villa.later} →
                  </Link>
                </div>
              </div>
              <StayCalendar months={months} nights={nights} checkIn={checkIn} checkOut={checkOut} lang={lang} href={(sel) => query({ in: sel.in, out: sel.out, problem: null })} />
              {checkIn && (
                <Link href={query({ in: null, out: null })} scroll={false} className="self-start text-sm text-ink-tertiary underline">
                  {t.villa.clear}
                </Link>
              )}
            </section>
          </div>

          <aside id="price" className="flex min-w-0 scroll-mt-4 flex-col gap-4 rounded-2xl border border-line-soft bg-surface p-4 lg:sticky lg:top-4">
            <h2 className="text-display text-xl font-medium">{t.villa.price}</h2>
            <form method="get" action={path} className="grid grid-cols-2 gap-3">
              <input type="hidden" name="lang" value={lang} />
              <label className="col-span-2 flex min-w-0 flex-col sm:col-span-1 gap-1 text-xs text-ink-tertiary">
                {t.search.checkIn}
                <input className="input w-full min-w-0" type="date" name="in" required min={today} defaultValue={checkIn ?? ""} key={`in-${checkIn}`} />
              </label>
              <label className="col-span-2 flex min-w-0 flex-col sm:col-span-1 gap-1 text-xs text-ink-tertiary">
                {t.search.checkOut}
                <input className="input w-full min-w-0" type="date" name="out" required min={today} defaultValue={checkOut ?? ""} key={`out-${checkOut}`} />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary">
                {t.search.guests}
                <input className="input w-full min-w-0" type="number" name="guests" min={1} max={villa.maxGuests ?? 50} defaultValue={guests} />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary">
                {t.villa.coupon}
                <input className="input w-full min-w-0 uppercase" name="coupon" maxLength={40} defaultValue={code} autoComplete="off" />
              </label>
              <button type="submit" className="btn btn-secondary col-span-2 justify-center">
                {t.villa.apply}
              </button>
            </form>

            {(why || actionMessage) && (
              <p role="alert" className="text-sm text-danger">
                {actionMessage ?? why}
              </p>
            )}
            {couponProblem && (
              <p role="alert" className="text-sm text-danger">
                {t.coupon[couponProblem]}
              </p>
            )}

            {stay ? (
              <div className="flex flex-col gap-2 text-sm">
                <p className="text-ink-tertiary">
                  {formatDay(checkIn!, lang)} → {formatDay(checkOut!, lang)}
                </p>
                <details>
                  <summary className="flex cursor-pointer justify-between gap-3">
                    <span>
                      {t.villa.nightsLine(stay.nights)} <span className="text-ink-tertiary underline">{t.villa.perNight}</span>
                    </span>
                    <span>{money(stay.totalMinor)}</span>
                  </summary>
                  <ul className="mt-2 flex flex-col gap-1 border-l border-line-soft pl-3 text-ink-secondary">
                    {stay.nightly.map((n) => (
                      <li key={n.date} className="flex justify-between gap-3">
                        <span>{formatDay(n.date, lang)}</span>
                        <span>{money(n.finalRateMinor)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
                {discount > 0n && (
                  <p className="flex justify-between gap-3 text-success">
                    <span className="break-all">{t.villa.discount(code)}</span>
                    <span>−{money(discount)}</span>
                  </p>
                )}
                <p className="flex justify-between gap-3 border-t border-line-soft pt-2 text-lg font-medium">
                  <span>{t.villa.total}</span>
                  <span className="text-right">{money(total)}</span>
                </p>
                {stay.villasFree && <p className="text-ink-secondary">{t.search.left(leastFree(stay.villasFree))}</p>}
                <CancelLine terms={terms} lang={lang} />
                {pay && (
                  <>
                    <p className="flex justify-between gap-3">
                      <span>{t.villa.payNow}</span>
                      <span>{money(pay.nowMinor)}</span>
                    </p>
                    {pay.laterMinor > 0n && (
                      <p className="flex justify-between gap-3 text-ink-tertiary">
                        <span>{terms?.balanceDueOn ? t.villa.payLaterBy(formatDay(terms.balanceDueOn, lang)) : t.villa.payLater}</span>
                        <span>{money(pay.laterMinor)}</span>
                      </p>
                    )}
                    {pay.converted && <p className="text-xs text-ink-tertiary">{t.villa.charged(formatMoney(pay.chargeMinor, "IDR", lang))}</p>}
                  </>
                )}
              </div>
            ) : (
              !why && <p className="text-sm text-ink-secondary">{t.search.pickDates}</p>
            )}

            <form id="book-form" action={bookStayAction} className="flex flex-col gap-2">
              <input type="hidden" name="slug" value={site.slug} />
              <input type="hidden" name="villaId" value={villa.id} />
              <input type="hidden" name="in" value={checkIn ?? ""} />
              <input type="hidden" name="out" value={checkOut ?? ""} />
              <input type="hidden" name="guests" value={guests} />
              <input type="hidden" name="coupon" value={discount > 0n ? code : ""} />
              <input type="hidden" name="lang" value={lang} />
              <button type="submit" className="btn btn-accent btn-lg w-full justify-center" disabled={!canBook}>
                {t.villa.book}
              </button>
              <p className="text-xs text-ink-tertiary">{t.villa.bookHint}</p>
            </form>
          </aside>
        </div>
      </div>
      <ActionBar>
        {canBook ? (
          <>
            <a href="#price" className="min-w-0">
              <span className="block font-medium">{money(total)}</span>
              <span className="block text-xs text-ink-tertiary">{t.villa.nightsLine(stay.nights)}</span>
            </a>
            <button type="submit" form="book-form" className="btn btn-accent btn-lg shrink-0">
              {t.villa.book}
            </button>
          </>
        ) : (
          <>
            <span className="text-sm text-ink-secondary">{checkIn && !checkOut ? t.villa.calendarHintOut : t.search.pickDates}</span>
            <a href={stay || why ? "#price" : "#dates"} className="btn btn-accent shrink-0">
              {stay || why ? t.villa.price : t.villa.calendar}
            </a>
          </>
        )}
      </ActionBar>
    </SiteShell>
  );
}

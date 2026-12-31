import { notFound } from "next/navigation";
import Link from "next/link";
import { ActionBar, SiteShell } from "@/components/booking-site/site-shell";
import { CancelLine } from "@/components/booking-site/hold-shell";
import { Photo } from "@/components/booking-site/photo";
import { ShareButton } from "@/components/booking-site/share-button";
import { TileMap } from "@/components/villas/tile-map";
import { roughly } from "@/features/villas/tile-map-pure";
import { baliDate } from "@/features/availability/villa-availability";
import { siteText } from "@/features/booking-site/i18n";
import { first, jsonLd, langUrl, siteBrand, siteMetadata } from "@/features/booking-site/page-helpers";
import { formatDay, formatMoney, isIsoDate, nightsBetween, stayProblem, stayTerms } from "@/features/booking-site/pure";
import { getPublicSite, listedVillas, searchStays, siteIntro, siteLang, type SiteVilla, leastFree } from "@/features/booking-site/services";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ site: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params, searchParams }: Props) {
  const site = await getPublicSite((await params).site);
  if (!site) return { robots: { index: false } };
  const lang = siteLang(site, (await searchParams).lang);
  const image = (await listedVillas(site)).find((v) => v.photos.length > 0)?.photos[0].url;
  return siteMetadata(site, lang, `/book/${site.slug}`, { title: site.title, description: siteIntro(site, lang), image });
}

export default async function SiteSearchPage({ params, searchParams }: Props) {
  const site = await getPublicSite((await params).site);
  if (!site) notFound();
  const sp = await searchParams;
  const lang = siteLang(site, sp.lang);
  const t = siteText(lang);
  const today = baliDate();
  const checkIn = first(sp.in);
  const checkOut = first(sp.out);
  const guests = Math.min(50, Math.max(1, Number(first(sp.guests)) || 2));
  const asked = checkIn !== "" || checkOut !== "";
  const problem = asked ? stayProblem(checkIn, checkOut, today) : null;
  const dated = asked && !problem;

  const found = dated ? await searchStays(site, { checkIn, checkOut, guests }) : null;
  const villas: SiteVilla[] = found ? found.free.map((f) => f.villa) : asked ? [] : await listedVillas(site);
  const nights = dated ? nightsBetween(checkIn, checkOut) : 0;
  const stayQuery = dated ? `in=${checkIn}&out=${checkOut}&guests=${guests}&` : "";
  const query = (l: string) => `${stayQuery}lang=${l}`;
  const onMap = villas.flatMap((villa, i) => (villa.coordinates ? [{ at: roughly(villa.coordinates), item: { villa, stay: found?.free[i]?.stay } }] : []));
  const hero = villas.find((v) => v.photos.length > 0)?.photos[0];

  return (
    <SiteShell wide brand={await siteBrand(site)} name={site.title} homeHref={`/book/${site.slug}?lang=${lang}`} lang={lang} langHref={(l) => `/book/${site.slug}?${query(l)}`} contact={{ email: site.contactEmail, phone: site.contactPhone, whatsapp: site.contactWhatsapp }}>
      {site.preview && <p className="mb-4 rounded-xl border border-warning bg-surface px-4 py-3 text-sm">{t.villa.preview}</p>}
      {!site.preview && !asked && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={jsonLd({
            "@context": "https://schema.org",
            "@type": "LodgingBusiness",
            name: site.title,
            url: langUrl(`/book/${site.slug}`, site, lang),
            description: siteIntro(site, lang) || undefined,
            email: site.contactEmail || undefined,
            telephone: site.contactPhone || undefined,
            image: hero?.url,
          })}
        />
      )}
      <div className="flex flex-col gap-6">
        <header className="not-framed flex flex-col gap-2">
          <h1 className="text-display text-3xl md:text-5xl font-medium break-words">{site.title}</h1>
          {siteIntro(site, lang) && <p className="max-w-[640px] whitespace-pre-line text-ink-secondary">{siteIntro(site, lang)}</p>}
          {!site.preview && (
            <div>
              <ShareButton path={`/book/${site.slug}?${query(lang)}`} title={site.title} lang={lang} />
            </div>
          )}
        </header>

        <form id="main-search" method="get" className="scroll-mt-4 grid grid-cols-2 gap-3 rounded-2xl border border-line-soft bg-surface p-4 md:grid-cols-[1fr_1fr_120px_auto] md:items-end">
          <input type="hidden" name="lang" value={lang} />
          <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary">
            {t.search.checkIn}
            <input className="input w-full min-w-0" type="date" name="in" required min={today} defaultValue={isIsoDate(checkIn) ? checkIn : ""} />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary">
            {t.search.checkOut}
            <input className="input w-full min-w-0" type="date" name="out" required min={today} defaultValue={isIsoDate(checkOut) ? checkOut : ""} />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary">
            {t.search.guests}
            <input className="input w-full min-w-0" type="number" name="guests" min={1} max={50} defaultValue={guests} />
          </label>
          <button className="btn btn-accent btn-lg justify-center self-end" type="submit">
            {t.search.go}
          </button>
        </form>

        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {t.problem[problem]}
          </p>
        ) : found ? (
          <p className="text-sm text-ink-secondary">
            {formatDay(checkIn, lang)} → {formatDay(checkOut, lang)}. {found.free.length > 0 ? t.search.results(found.free.reduce((n, f) => n + (f.stay.villasFree ? leastFree(f.stay.villasFree) : 1), 0)) : t.search.none}
            {found.free.length > 0 && found.notFree > 0 && <span className="block text-ink-tertiary">{t.search.taken(found.notFree)}</span>}
          </p>
        ) : (
          <p className="text-sm text-ink-secondary">{villas.length > 0 ? t.search.pickDates : t.search.empty}</p>
        )}

        <ul id="villas" className="grid gap-5 md:grid-cols-2">
          {villas.map((villa, i) => {
            const stay = found?.free[i]?.stay;
            return (
              <li key={villa.id} className="min-w-0">
                <Link href={`/book/${site.slug}/villa/${villa.id}?${query(lang)}`} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line-soft bg-surface">
                  <div className="relative aspect-[4/3] bg-muted">
                    {villa.photos[0] ? (
                      <Photo url={villa.photos[0].url} alt={villa.name} sizes="(min-width: 768px) 520px, 100vw" priority={i === 0} />
                    ) : (
                      <span className="absolute inset-0 flex items-center justify-center text-sm text-ink-tertiary">{t.search.noPhoto}</span>
                    )}
                  </div>
                  <div className="flex flex-1 flex-col gap-2 p-4">
                    <h2 className="text-display text-xl font-medium break-words group-hover:text-accent">{villa.name}</h2>
                    <p className="text-sm text-ink-tertiary break-words">
                      {[villa.bedrooms > 0 ? t.search.bedrooms(villa.bedrooms) : null, villa.maxGuests ? t.search.upTo(villa.maxGuests) : null, villa.sameVillas > 1 ? t.search.sameVillas(villa.sameVillas) : null, villa.location].filter(Boolean).join(" · ")}
                    </p>
                    {villa.summary && <p className="line-clamp-2 text-sm text-ink-secondary">{villa.summary}</p>}
                    <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-2">
                      {stay ? (
                        <div>
                          <p>
                            <span className="text-xl font-medium">{formatMoney(stay.totalMinor, stay.currency, lang)}</span>
                            <span className="block text-xs text-ink-tertiary">{t.search.forStay(nights)}</span>
                            {stay.villasFree && <span className="block text-xs text-ink-secondary">{t.search.left(leastFree(stay.villasFree))}</span>}
                          </p>
                          <CancelLine terms={stayTerms({ ...villa, balanceDueDays: site.balanceDueDays }, checkIn, today)} lang={lang} />
                        </div>
                      ) : (
                        <span />
                      )}
                      <span className="btn btn-secondary btn-sm">{t.search.view}</span>
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>

        {onMap.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-display text-2xl font-medium">{t.search.map}</h2>
            <TileMap
              label={t.search.map}
              points={onMap}
              pin={(here) => {
                const [{ villa, stay }] = here;
                return here.length === 1 ? (
                  <Link href={`/book/${site.slug}/villa/${villa.id}?${query(lang)}`} className="tile-map-label" aria-label={stay ? `${villa.name}, ${formatMoney(stay.totalMinor, stay.currency, lang)}` : villa.name}>
                    {stay ? formatMoney(stay.totalMinor, stay.currency, lang) : villa.name}
                  </Link>
                ) : (
                  <a href="#villas" className="tile-map-label" aria-label={here.map((h) => h.villa.name).join(", ")}>
                    {t.search.here(here.length)}
                  </a>
                );
              }}
            />
            <p className="tile-map-note">{t.search.mapNote}</p>
          </section>
        )}
      </div>
      {!dated && villas.length > 0 && (
        <ActionBar>
          <span className="text-sm text-ink-secondary">{t.search.pickDates}</span>
          <a href="#main-search" className="btn btn-accent shrink-0">
            {t.search.go}
          </a>
        </ActionBar>
      )}
    </SiteShell>
  );
}

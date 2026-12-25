import { notFound } from "next/navigation";
import Link from "next/link";
import { SiteShell } from "@/components/booking-site/site-shell";
import { TripForm } from "@/components/booking-site/trip-client";
import { baliDate } from "@/features/availability/villa-availability";
import { siteText } from "@/features/booking-site/i18n";
import { first, siteBrand, siteMetadata } from "@/features/booking-site/page-helpers";
import { formatDay, stayProblem } from "@/features/booking-site/pure";
import { getPublicSite, loadVillas, siteLang } from "@/features/booking-site/services";
import { addVillaAction, startTripAction } from "@/features/booking-site/trip-actions";
import { tripText } from "@/features/booking-site/trip-text";
import { lastTrip } from "@/features/booking-site/trips";
import { TRIP_LIMITS } from "@/features/booking-site/trips-pure";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ site: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params, searchParams }: Props) {
  const site = await getPublicSite((await params).site);
  if (!site) return { robots: { index: false } };
  const lang = siteLang(site, (await searchParams).lang);
  const t = tripText(lang);
  return siteMetadata(site, lang, `/book/${site.slug}/together`, { title: `${t.start.title} · ${site.title}`, cardTitle: t.start.title, description: t.cardText, neverIndex: true });
}

/** Where "Choose with friends" on a villa page leads: add to the trip on this device, or start one. */
export default async function StartTripPage({ params, searchParams }: Props) {
  const site = await getPublicSite((await params).site);
  if (!site) notFound();
  const sp = await searchParams;
  const lang = siteLang(site, sp.lang);
  const t = tripText(lang);
  const villaId = site.villaIds.find((v) => v === first(sp.villa)) ?? null;
  const [villa] = villaId ? await loadVillas(site.organizationId, [villaId]) : [];
  const dated = stayProblem(first(sp.in), first(sp.out), baliDate()) === null;
  const stay = { in: dated ? first(sp.in) : "", out: dated ? first(sp.out) : "", guests: String(Math.min(50, Math.max(1, Number(first(sp.guests)) || 2))) };
  const last = villa ? await lastTrip(site.organizationId) : null;
  const query = (l: string) => new URLSearchParams({ ...(villa ? { villa: villa.id } : {}), ...(dated ? { in: stay.in, out: stay.out } : {}), guests: stay.guests, lang: l }).toString();
  const back = villa ? `/book/${site.slug}/villa/${villa.id}?${query(lang)}` : `/book/${site.slug}?lang=${lang}`;

  return (
    <SiteShell brand={await siteBrand(site)} name={site.title} homeHref={`/book/${site.slug}?lang=${lang}`} lang={lang} langHref={(l) => `/book/${site.slug}/together?${query(l)}`} contact={{ email: site.contactEmail, phone: site.contactPhone, whatsapp: site.contactWhatsapp }}>
      {site.preview && <p className="mb-4 rounded-xl border border-warning bg-surface px-4 py-3 text-sm">{siteText(lang).villa.preview}</p>}
      <div className="flex flex-col gap-6">
        <Link href={back} className="text-sm text-ink-tertiary hover:text-ink">
          ← {villa ? villa.name : siteText(lang).villa.back}
        </Link>
        <header className="flex flex-col gap-2">
          <h1 className="text-display text-3xl font-medium break-words">{t.start.title}</h1>
          <p className="text-ink-secondary">{t.start.body}</p>
        </header>

        {last && villa && (
          <>
            <TripForm action={addVillaAction} lang={lang} className="flex flex-col gap-2">
              <input type="hidden" name="slug" value={site.slug} />
              <input type="hidden" name="token" value={last.token} />
              <input type="hidden" name="villaId" value={villa.id} />
              <input type="hidden" name="lang" value={lang} />
              <button type="submit" className="btn btn-accent btn-lg w-full justify-center !whitespace-normal break-words">
                {t.start.addTo(last.trip.title)}
              </button>
            </TripForm>
            <p className="text-sm text-ink-tertiary">{t.start.or}</p>
          </>
        )}

        <TripForm action={startTripAction} lang={lang} className="flex flex-col gap-4 rounded-2xl border border-line-soft bg-surface p-4">
          <input type="hidden" name="slug" value={site.slug} />
          <input type="hidden" name="villaId" value={villa?.id ?? ""} />
          <input type="hidden" name="in" value={stay.in} />
          <input type="hidden" name="out" value={stay.out} />
          <input type="hidden" name="guests" value={stay.guests} />
          <input type="hidden" name="lang" value={lang} />
          {villa && (
            <p className="text-sm text-ink-secondary break-words">
              {t.start.villa}: {villa.name}
              {dated && ` · ${formatDay(stay.in, lang)} → ${formatDay(stay.out, lang)}`}
            </p>
          )}
          <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
            {t.start.name}
            <input name="name" required maxLength={TRIP_LIMITS.name} autoComplete="given-name" placeholder={t.start.namePlaceholder} className="input w-full !text-base" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
            {t.start.tripTitle}
            <input name="title" maxLength={TRIP_LIMITS.title} autoComplete="off" placeholder={t.start.titlePlaceholder} className="input w-full !text-base" />
          </label>
          <button type="submit" className={`btn btn-lg w-full justify-center ${last ? "btn-secondary" : "btn-accent"}`}>
            {t.start.go}
          </button>
        </TripForm>
      </div>
    </SiteShell>
  );
}

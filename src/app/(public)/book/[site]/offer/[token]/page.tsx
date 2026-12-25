import { notFound } from "next/navigation";
import Link from "next/link";
import { SiteShell } from "@/components/booking-site/site-shell";
import { CancelLine } from "@/components/booking-site/hold-shell";
import { Photo } from "@/components/booking-site/photo";
import { requireDb } from "@/lib/db/client";
import { baliDate } from "@/features/availability/villa-availability";
import { bookStayAction } from "@/features/booking-site/guest-actions";
import { siteText } from "@/features/booking-site/i18n";
import { first, siteBrand, siteMetadata } from "@/features/booking-site/page-helpers";
import { formatDay, formatMoney, nightsBetween, stayTerms } from "@/features/booking-site/pure";
import { findOffer, getPublicSite, loadVillas, offerState, payPreview, quoteVillas, siteLang } from "@/features/booking-site/services";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ site: string; token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params, searchParams }: Props) {
  const site = await getPublicSite((await params).site);
  if (!site) return { robots: { index: false } };
  const lang = siteLang(site, (await searchParams).lang);
  return siteMetadata(site, lang, `/book/${site.slug}`, { title: `${siteText(lang).offer.title} · ${site.title}`, neverIndex: true });
}

export default async function SiteOfferPage({ params, searchParams }: Props) {
  const { site: slug, token } = await params;
  const site = await getPublicSite(slug);
  if (!site) notFound();
  const offer = await findOffer(site.organizationId, token);
  if (!offer) notFound();
  const [villa] = await loadVillas(site.organizationId, [offer.villaId]);
  if (!villa) notFound();
  const sp = await searchParams;
  const lang = siteLang(site, sp.lang);
  const t = siteText(lang);
  const state = await offerState(requireDb(), offer);
  const free = state === "open" ? (await quoteVillas(site.organizationId, [villa], offer.checkIn, offer.checkOut, { ignoreStayLimits: true })).get(villa.id)?.available === true : false;
  const problem = first(sp.problem);
  const message =
    state !== "open" ? t.offer[state] : problem ? (t.book[problem as keyof typeof t.book] ?? t.book.failed) : !free ? t.offer.taken : null;
  const pay = state === "open" ? await payPreview(site.organizationId, offer.priceMinor, offer.currency) : null;
  const terms = state === "open" ? stayTerms({ ...villa, balanceDueDays: site.balanceDueDays }, offer.checkIn, baliDate()) : null;
  const money = (m: bigint) => formatMoney(m, offer.currency, lang);

  return (
    <SiteShell brand={await siteBrand(site)} name={site.title} homeHref={`/book/${site.slug}?lang=${lang}`} lang={lang} langHref={(l) => `/book/${site.slug}/offer/${token}?lang=${l}`} contact={{ email: site.contactEmail, phone: site.contactPhone, whatsapp: site.contactWhatsapp }}>
      <div className="flex flex-col gap-5">
        {site.preview && <p className="rounded-xl border border-warning bg-surface px-4 py-3 text-sm">{t.villa.preview}</p>}
        <p className="text-[11px] uppercase tracking-widest text-ink-tertiary">{t.offer.title}</p>
        <h1 className="text-display text-3xl font-medium break-words">{villa.name}</h1>
        {villa.photos[0] && (
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
            <Photo url={villa.photos[0].url} alt={villa.name} sizes="(min-width: 640px) 610px, 100vw" priority />
          </div>
        )}
        <div className="flex flex-col gap-2 rounded-2xl border border-line-soft bg-surface p-4">
          <p>
            {formatDay(offer.checkIn, lang)} → {formatDay(offer.checkOut, lang)} · {t.villa.nightsLine(nightsBetween(offer.checkIn, offer.checkOut))}
          </p>
          <p className="text-2xl font-medium">{money(offer.priceMinor)}</p>
          {pay && pay.laterMinor > 0n && (
            <p className="text-sm text-ink-secondary">
              {t.villa.payNow}: {money(pay.nowMinor)} · {terms?.balanceDueOn ? t.villa.payLaterBy(formatDay(terms.balanceDueOn, lang)) : t.villa.payLater}: {money(pay.laterMinor)}
            </p>
          )}
          <CancelLine terms={terms} lang={lang} />
          {pay?.converted && <p className="text-xs text-ink-tertiary">{t.villa.charged(formatMoney(pay.chargeMinor, "IDR", lang))}</p>}
          {state === "open" && <p className="text-sm text-ink-tertiary">{t.offer.until(formatDay(offer.expiresOn, lang))}</p>}
        </div>
        {message && (
          <p role="alert" className="text-sm text-danger">
            {message} {state !== "open" && t.offer.contact}
          </p>
        )}
        {state === "open" && free ? (
          <form action={bookStayAction} className="flex flex-col gap-3">
            <input type="hidden" name="slug" value={site.slug} />
            <input type="hidden" name="offer" value={token} />
            <input type="hidden" name="lang" value={lang} />
            <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
              {t.search.guests}
              <input className="input w-full" type="number" name="guests" min={1} max={villa.maxGuests ?? 50} defaultValue={2} required />
            </label>
            <button type="submit" className="btn btn-accent btn-lg w-full justify-center" disabled={site.preview}>
              {t.offer.book}
            </button>
            <p className="text-xs text-ink-tertiary">{t.villa.bookHint}</p>
          </form>
        ) : (
          <Link href={`/book/${site.slug}?lang=${lang}`} className="btn btn-secondary justify-center">
            {t.ended.search}
          </Link>
        )}
      </div>
    </SiteShell>
  );
}

import * as React from "react";
import { SiteShell } from "./site-shell";
import { siteText } from "@/features/booking-site/i18n";
import type { holdPage } from "@/features/booking-site/hold-page";
import { formatDay, formatMoney, type SiteLang, type StayTerms } from "@/features/booking-site/pure";

type Ctx = Awaited<ReturnType<typeof holdPage>>;

/** A booking page in the company's frame. `path` is the part after the token. */
export function HoldShell({ ctx, token, path = "", children }: { ctx: Ctx; token: string; path?: string; children: React.ReactNode }) {
  return (
    <SiteShell brand={ctx.brand} name={ctx.name} homeHref={ctx.siteHref} lang={ctx.lang} langHref={(l) => `/book/hold/${token}${path}?lang=${l}`} contact={{ email: ctx.contactEmail, phone: ctx.contactPhone, whatsapp: ctx.contactWhatsapp }}>
      {children}
    </SiteShell>
  );
}

export function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-line-soft bg-surface p-4">
      {title && <h2 className="text-display text-lg font-medium">{title}</h2>}
      {children}
    </section>
  );
}

export function Heading({ eyebrow, title, body }: { eyebrow?: string; title: string; body?: string }) {
  return (
    <header className="flex flex-col gap-2">
      {eyebrow && <span className="text-[11px] uppercase tracking-widest text-ink-tertiary">{eyebrow}</span>}
      <h1 className="text-display text-2xl md:text-3xl font-medium break-words">{title}</h1>
      {body && <p className="text-sm text-ink-secondary">{body}</p>}
    </header>
  );
}

export function Row({ label, value, strong = false }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "border-t border-line-soft pt-2 text-lg font-medium" : "text-sm"}`}>
      <dt className={strong ? "" : "text-ink-tertiary"}>{label}</dt>
      <dd className="min-w-0 break-words text-right">{value}</dd>
    </div>
  );
}

/** Until when cancelling is free. Nothing when the company has not said. */
export function CancelLine({ terms, lang }: { terms: StayTerms | null; lang: SiteLang }) {
  const t = siteText(lang).villa;
  if (!terms?.refund) return null;
  return terms.refund === "free" ? (
    <p className="text-sm font-medium text-success">{t.freeCancel(formatDay(terms.freeCancelUntil!, lang))}</p>
  ) : (
    <p className="text-sm text-ink-secondary">{terms.refund === "over" ? t.freeCancelOver : t.noRefund}</p>
  );
}

/** Villa, dates, guests and the price with any discount. */
export function StaySummary({
  lang,
  villa,
  stay,
  price,
  terms,
}: {
  lang: SiteLang;
  villa: string;
  stay: { checkIn: string; checkOut: string; nights: number; guests: number; currency: string; totalMinor: bigint | string };
  price: Ctx["price"];
  terms: StayTerms | null;
}) {
  const t = siteText(lang);
  const money = (m: bigint | string) => formatMoney(m, stay.currency, lang);
  return (
    <Card title={t.pay.stay}>
      <dl className="flex flex-col gap-2">
        <Row label={t.pay.villa} value={villa} />
        <Row label={t.pay.dates} value={`${formatDay(stay.checkIn, lang)} → ${formatDay(stay.checkOut, lang)}`} />
        <Row label={t.pay.nights} value={stay.nights} />
        <Row label={t.pay.guests} value={stay.guests} />
        {price && price.discountMinor > 0n && (
          <>
            <Row label={t.villa.price} value={money(price.listMinor)} />
            <Row label={t.villa.discount(price.couponCode ?? "")} value={`−${money(price.discountMinor)}`} />
          </>
        )}
        <Row strong label={t.pay.total} value={money(stay.totalMinor)} />
      </dl>
      <CancelLine terms={terms} lang={lang} />
    </Card>
  );
}

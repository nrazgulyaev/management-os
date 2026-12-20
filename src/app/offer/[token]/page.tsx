import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPublicOffer } from "@/lib/development/server/sales/unit-board";
import { formatUsdMinor } from "@/lib/development/sales/unit-board-pure";
import { OfferSchemes } from "./offer-schemes";

/**
 * Public, token-gated offer page a seller shares with a buyer. Read-only:
 * shows the unit, the price locked at offer time and the payment plans the
 * seller picked. No payment is taken here; the contract is signed separately.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your villa offer",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Makassar" });

export default async function OfferPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const offer = await getPublicOffer(token);
  if (!offer) notFound();

  const contact = (
    <div className="flex flex-col gap-1 text-sm">
      {offer.seller.name ? <div className="text-ink font-medium">{offer.seller.name}</div> : null}
      <div className="text-ink-3">{offer.orgName}</div>
      <div className="flex flex-wrap gap-2 pt-2">
        {offer.seller.whatsapp ? (
          <a
            className="px-4 py-2 rounded-full bg-ink text-ink-inverse text-sm"
            href={`https://wa.me/${offer.seller.whatsapp.replace(/[^0-9]/g, "")}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            WhatsApp
          </a>
        ) : null}
        {offer.seller.email ? (
          <a className="px-4 py-2 rounded-full border border-line-soft text-ink text-sm" href={`mailto:${offer.seller.email}`}>
            Email
          </a>
        ) : null}
      </div>
    </div>
  );

  if (offer.state !== "active") {
    const text =
      offer.state === "unavailable"
        ? "This unit has just been reserved or taken off the market."
        : offer.state === "expired"
          ? `This offer expired on ${fmtDate(offer.validUntil)}.`
          : "This offer has been withdrawn.";
    return (
      <main className="min-h-screen bg-canvas flex items-center justify-center px-5 py-16">
        <div className="max-w-md w-full rounded-2xl border border-line-soft bg-surface p-8 flex flex-col gap-4">
          <div className="text-xs uppercase tracking-[0.18em] text-ink-3">{offer.projectName}</div>
          <h1 className="text-2xl font-semibold text-ink">{offer.unit.label}</h1>
          <p className="text-ink-2">{text} Ask us for a current offer or a similar unit.</p>
          {contact}
        </div>
      </main>
    );
  }

  const facts: Array<[string, string]> = [];
  if (offer.unit.unitType) facts.push(["Type", offer.unit.unitType]);
  if (offer.unit.bedrooms) facts.push(["Bedrooms", String(offer.unit.bedrooms)]);
  if (offer.unit.bathrooms) facts.push(["Bathrooms", String(offer.unit.bathrooms)]);
  if (offer.unit.builtAreaSqm) facts.push(["Built area", `${offer.unit.builtAreaSqm} m²`]);
  if (offer.unit.landAreaSqm) facts.push(["Land", `${offer.unit.landAreaSqm} m²`]);
  if (offer.unit.viewType) facts.push(["View", offer.unit.viewType]);
  if (offer.unit.constructionProgress != null && offer.unit.constructionProgress > 0)
    facts.push(["Construction", `${Math.round(offer.unit.constructionProgress)}% complete`]);

  return (
    <main className="min-h-screen bg-canvas">
      <header
        className="relative min-h-[300px] sm:min-h-[380px] flex items-end bg-ink"
        style={
          offer.heroImageUrl
            ? { backgroundImage: `linear-gradient(to top, rgba(0,0,0,.65), rgba(0,0,0,.05)), url(${JSON.stringify(offer.heroImageUrl)})`, backgroundSize: "cover", backgroundPosition: "center" }
            : undefined
        }
      >
        <div className="w-full max-w-4xl mx-auto px-5 sm:px-8 pb-8 pt-16 text-white">
          <div className="text-xs uppercase tracking-[0.2em] opacity-80">
            {offer.projectName}
            {offer.projectLocation ? ` · ${offer.projectLocation}` : ""}
          </div>
          <h1 className="text-3xl sm:text-5xl font-semibold mt-2">{offer.unit.label}</h1>
          {offer.buyerName ? <p className="mt-2 opacity-90">Prepared for {offer.buyerName}</p> : null}
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-5 sm:px-8 py-10 grid gap-10 md:grid-cols-[1fr_280px]">
        <div className="flex flex-col gap-10">
          <section className="flex flex-col gap-2">
            <div className="text-xs uppercase tracking-[0.18em] text-ink-3">Price</div>
            <div className="text-4xl font-semibold text-ink tabular-nums">{formatUsdMinor(offer.priceUsdMinor)}</div>
            <div className="text-sm text-ink-3">Held for you until {fmtDate(offer.validUntil)}</div>
          </section>

          {offer.note ? (
            <section className="rounded-xl bg-muted px-5 py-4 text-ink-2 whitespace-pre-line">{offer.note}</section>
          ) : null}

          {facts.length ? (
            <section className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {facts.map(([k, v]) => (
                <div key={k} className="rounded-xl border border-line-soft bg-surface px-4 py-3">
                  <div className="text-xs text-ink-3">{k}</div>
                  <div className="text-ink font-medium mt-0.5">{v}</div>
                </div>
              ))}
            </section>
          ) : null}

          <OfferSchemes priceUsdMinor={offer.priceUsdMinor} schemes={offer.schemes} />

          <p className="text-xs text-ink-3 leading-relaxed">
            Indicative offer. Final terms, taxes and the legal structure are set in the sale contract. No
            payment is taken on this page.
          </p>
        </div>

        <aside className="md:sticky md:top-8 h-fit rounded-2xl border border-line-soft bg-surface p-6 flex flex-col gap-3">
          <div className="text-xs uppercase tracking-[0.18em] text-ink-3">Your contact</div>
          {contact}
        </aside>
      </div>
    </main>
  );
}

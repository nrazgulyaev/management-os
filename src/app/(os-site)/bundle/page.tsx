import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { Shot } from "@/components/os-site/shot";
import {
  CtaPair,
  Eyebrow,
  Faq,
  FeatureRow,
  FinalCta,
  ScreenPanel,
  SectionHead,
  Stage,
  TintCard,
  TwoTone,
} from "@/components/os-site/primitives";
import { OS_ROUTES } from "@/components/os-site/site-nav";
import { PRICING_PLANS, PRICING_COPY, type TierKey } from "@/lib/marketing/pricing-tiers";

export const metadata: Metadata = osPageMetadata("/bundle", {
  title: "Bundle · Build it, sell it, run it",
  description:
    "Management OS and Development OS in one plan, with villa handover from construction to management. Compare the bundle with buying both products separately.",
});

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

export default function BundlePage() {
  const col = (key: string) => PRICING_PLANS.find((p) => p.key === key);
  const mgmt = col("management-only");
  const dev = col("development-only");
  const bundle = col("bundle");

  const rows = (["starter", "pro", "scale"] as TierKey[]).flatMap((k) => {
    const m = mgmt?.tiers.find((t) => t.key === k);
    const d = dev?.tiers.find((t) => t.key === k);
    const b = bundle?.tiers.find((t) => t.key === k);
    if (!m?.monthlyUsd || !d?.monthlyUsd || !b?.monthlyUsd) return [];
    const separate = m.monthlyUsd + d.monthlyUsd;
    const save = separate - b.monthlyUsd;
    return [{ key: k, name: b.name, m: m.monthlyUsd, d: d.monthlyUsd, separate, bundle: b.monthlyUsd, save, pct: Math.round((save / separate) * 100), highlight: !!b.highlight, limits: b.limits }];
  });

  return (
    <>
      {/* 1 · Hero */}
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1100px]">
            <Eyebrow>Management OS + Development OS</Eyebrow>
            <TwoTone as="h1" muted="Build it, sell it, run it" strong="and type nothing twice." />
            <p className="osx-lead m-0">
              Develop a villa in Development OS, then hand it over to Management OS when it opens.
              One plan and one price for both.
            </p>
            <CtaPair product="both" signIn />
          </div>
          <Stage photo="pool" minHeight={640} className="mt-12" priority>
            <div className="absolute left-4 right-4 top-6 md:left-10 md:right-auto md:top-12 md:w-[600px] lg:w-[700px] osx-float">
              <Shot name="win-dev" sizes="(min-width: 768px) 700px, 200vw" priority className="osx-hero-shot" />
            </div>
            <div className="hidden md:block absolute right-10 bottom-10 w-[440px] lg:w-[540px] osx-float-slow">
              <Shot name="win-mgmt" sizes="540px" priority />
            </div>
          </Stage>
        </div>
      </section>

      {/* 2 · Lifecycle with handover */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="The full lifecycle"
            muted="Three steps,"
            strong="one company."
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <TintCard tint="lemon" num={1} title="Build" visual={<Shot name="d-next" ratio={1.4} />}>
              Budget, BOQ, purchase orders and site reports, with investors watching the costs.
            </TintCard>
            <TintCard tint="sky" num={2} title="Sell" visual={<Shot name="d-sales" ratio={1.4} />}>
              Reservations, contracts and payment plans, with buyers in their own portal.
            </TintCard>
            <TintCard tint="olive" num={3} title="Run" visual={<Shot name="m-arrivals" ratio={1.4} />}>
              Bookings, housekeeping, owner statements and payouts for the finished villas.
            </TintCard>
          </div>
        </div>
      </section>

      {/* 3 · Handover */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <FeatureRow
            eyebrow="Villa handover"
            title="The villa you built becomes a villa you manage."
            body="When construction and sales are done, create a handover. Villa details and the owner split are sent to the Management OS side, and nothing is created until the receiving administrator accepts."
            bullets={[
              "Villa details: beds, baths, areas and location",
              "Owners and their shares, validated to total 100%",
              "Accept or decline on the receiving side",
              "Within one company or between two companies on Arconique OS",
            ]}
            screen={<ScreenPanel tint="olive" minHeight={440}><Shot name="d-handover" /></ScreenPanel>}
          />
        </div>
      </section>

      {/* 4 · Price comparison */}
      <section className="osx-section" id="price">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="Bundle pricing"
            muted="Cheaper than two"
            strong="separate subscriptions."
            lead={`Monthly prices in USD. ${PRICING_COPY.trialBanner}.`}
            action={<Link href={OS_ROUTES.pricing} className="osx-btn osx-btn-light">Full pricing →</Link>}
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {rows.map((r) => (
              <div key={r.key} className={`${r.highlight ? "osx-tint-ink" : "osx-card"} rounded-[var(--os-radius)] p-7 flex flex-col gap-5`}>
                <div className="flex items-center justify-between">
                  <span className="text-[20px] font-medium">{r.name}</span>
                  {r.highlight ? <span className="osx-chip">Recommended</span> : null}
                </div>
                <div>
                  <div className="text-[13px]" style={{ opacity: 0.65 }}>Bundle</div>
                  <div className="text-[48px] leading-none tracking-[-0.04em] font-medium">
                    {usd(r.bundle)}<span className="text-[15px] tracking-normal" style={{ opacity: 0.6 }}>/mo</span>
                  </div>
                </div>
                <div className="flex flex-col gap-2 text-[14px]" style={{ borderTop: "1px solid currentColor", borderColor: "rgba(127,127,127,0.3)", paddingTop: 14 }}>
                  <div className="flex justify-between"><span style={{ opacity: 0.7 }}>Management OS {r.name}</span><span>{usd(r.m)}</span></div>
                  <div className="flex justify-between"><span style={{ opacity: 0.7 }}>Development OS {r.name}</span><span>{usd(r.d)}</span></div>
                  <div className="flex justify-between font-medium"><span>Bought separately</span><span>{usd(r.separate)}</span></div>
                  <div className="flex justify-between font-medium" style={{ color: r.highlight ? "#8CE99A" : "#0B7A55" }}>
                    <span>You save</span><span>{usd(r.save)}/mo ({r.pct}%)</span>
                  </div>
                </div>
                <div className="text-[13px] mt-auto" style={{ opacity: 0.8 }}>
                  {r.limits.villas} villas · {r.limits.projects} {r.limits.projects === 1 ? "project" : "projects"} · {r.limits.users} users
                </div>
              </div>
            ))}
          </div>
          <p className="osx-small mt-6">
            Annual billing takes {PRICING_COPY.annualDiscountPct}% off. Enterprise is custom. <Link href={OS_ROUTES.demo} className="osx-link">Talk to us</Link>.
          </p>
        </div>
      </section>

      {/* 5 · Why bundle */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <SectionHead eyebrow="Why the bundle" muted="Beyond the discount," strong="the work stays connected." />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {[
              ["Two systems, one plan", "Site teams and villa teams each work in their own system, with their own sign-in. You pay for both together."],
              ["All portals included", "Owners, investors, buyers, guests and staff get their part from the first day."],
              ["Handover without re-typing", "Villa details and owners move across in one step."],
            ].map(([t, b]) => (
              <div key={t} className="osx-card p-6">
                <h3 className="osx-h3">{t}</h3>
                <p className="osx-body m-0 mt-2">{b}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap max-w-[860px]">
          <SectionHead eyebrow="FAQ" muted="Questions" strong="about the bundle." />
          <Faq
            items={[
              { q: "Can I start with one product and add the other later?", a: "Yes. Start with Management OS or Development OS and move to the bundle when you need both." },
              { q: "Do I need the bundle to hand over a villa?", a: "Handover sends a villa from a Development OS company to a Management OS company. The bundle gives you both under one plan." },
              { q: "Are portals included?", a: "Yes. Owner, investor and buyer portals come with their product." },
              { q: "Is there a free trial?", a: "Yes, 14 days, no credit card." },
            ]}
          />
        </div>
      </section>

      <FinalCta product="both" muted="Build it, sell it, run it." strong="Book a 30-minute demo." />
    </>
  );
}

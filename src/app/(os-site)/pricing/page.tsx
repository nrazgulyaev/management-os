/**
 * os.arconique.com /pricing — Management / Development / Bundle plans.
 *
 * Behaviour is unchanged from the Sprint 3b page: the PricingCycleToggle
 * flips `data-cycle` on the [data-pricing-grid="root"] wrapper and Tailwind
 * `group-data-[cycle=annual]:` variants show/hide the monthly or annual price
 * and CTA. Both CTAs are rendered server-side; each CTA encodes the
 * packaging_key + cycle for the trial flow.
 */

import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import {
  CompareTable,
  Eyebrow,
  Faq,
  FinalCta,
  TwoTone,
} from "@/components/os-site/primitives";
import {
  PRICING_COPY,
  PRICING_FAQ,
  PRICING_PLANS,
  type PlanColumn,
  type PricingTier,
} from "@/lib/marketing/pricing-tiers";
import { packagingKeyFor } from "@/lib/billing/marketing-mapping";
import { PricingCycleToggle } from "@/components/marketing/pricing-cycle-toggle";

export const metadata: Metadata = osPageMetadata("/pricing", {
  title: "Pricing",
  description:
    "Management OS, Development OS or both. Plans from $79 per month. 14-day free trial, no credit card.",
});

function formatPrice(monthlyUsd: number | null): string {
  if (monthlyUsd === null) return "Custom";
  return `$${monthlyUsd}`;
}

function formatLimit(value: number | "custom" | undefined): string {
  if (value === undefined) return "—";
  if (value === "custom") return "Custom";
  return value.toLocaleString();
}

function annualMonthly(monthlyUsd: number | null): number | null {
  return monthlyUsd === null ? null : Math.round((monthlyUsd * 12 * 0.85) / 12);
}

interface LimitRowSpec {
  label: string;
  key: keyof PricingTier["limits"];
}

const LIMIT_ROWS_BY_PLAN: Record<string, LimitRowSpec[]> = {
  "management-only": [
    { label: "Villas", key: "villas" },
    { label: "Users", key: "users" },
    { label: "AI calls / mo", key: "aiCalls" },
  ],
  "development-only": [
    { label: "Projects", key: "projects" },
    { label: "Users", key: "users" },
    { label: "AI calls / mo", key: "aiCalls" },
  ],
  bundle: [
    { label: "Villas", key: "villas" },
    { label: "Projects", key: "projects" },
    { label: "Users", key: "users" },
    { label: "AI calls / mo", key: "aiCalls" },
  ],
};

const PLAN_TINT: Record<string, string> = {
  "management-only": "osx-tint-sky",
  "development-only": "osx-tint-sand",
  bundle: "osx-tint-lemon",
};

const anchorOf = (plan: PlanColumn) => plan.key.replace(/-only$/, "");

export default function PricingPage() {
  return (
    <div data-stage10="pricing-page-consolidated">
      {/* Hero */}
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap flex flex-col items-center gap-6 text-center">
          <Eyebrow>Pricing</Eyebrow>
          <TwoTone as="h1" muted="One platform." strong="Pay for what you run." />
          <p className="osx-lead m-0 mx-auto">
            {PRICING_COPY.trialBanner}. Annual saves {PRICING_COPY.annualDiscountPct}%. Enterprise is custom — we will work it out together.
          </p>
          <PricingCycleToggle annualDiscountPct={PRICING_COPY.annualDiscountPct} className="mt-2" />
          <nav aria-label="Plans" className="flex flex-wrap justify-center gap-2">
            {PRICING_PLANS.map((p) => (
              <a key={p.key} href={`#${anchorOf(p)}`} className="osx-btn osx-btn-light osx-btn-sm">
                {p.name}
              </a>
            ))}
          </nav>
        </div>
      </section>

      {/* All plans live inside the grid root so the toggle reaches every price. */}
      <div className="group" data-pricing-grid="root" data-cycle="monthly">
        {PRICING_PLANS.map((plan, idx) => (
          <section
            key={plan.key}
            id={anchorOf(plan)}
            className="osx-section"
            style={{ scrollMarginTop: 72, ...(idx % 2 === 1 ? { background: "#fff" } : null) }}
          >
            <div className="osx-wrap">
              <div className="mb-10 flex flex-col gap-3">
                <h2 className="osx-h2">
                  <span className="osx-mute">{plan.name}.</span>
                  <br />
                  {plan.tagline}
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
                {plan.tiers.map((tier) => (
                  <TierCard
                    key={tier.key}
                    tier={tier}
                    planKey={plan.key}
                    limitRows={LIMIT_ROWS_BY_PLAN[plan.key]}
                    tint={PLAN_TINT[plan.key]}
                  />
                ))}
              </div>

              <div className="mt-16 mb-4"><h3 className="osx-h3">Compare {plan.name.toLowerCase()} plans</h3></div>
              <CompareTable
                caption={`${plan.name} plan comparison`}
                columns={["", ...plan.tiers.map((t) => t.name)]}
                highlight={Math.max(1, plan.tiers.findIndex((t) => t.highlight) + 1)}
                rows={[
                  {
                    label: "Price per month",
                    cells: plan.tiers.map((t) => (
                      <span key={t.key}>
                        <span className="group-data-[cycle=annual]:hidden">{formatPrice(t.monthlyUsd)}</span>
                        <span className="hidden group-data-[cycle=annual]:inline">{formatPrice(annualMonthly(t.monthlyUsd))}</span>
                        {t.monthlyUsd !== null ? " /mo" : ""}
                      </span>
                    )),
                  },
                  ...LIMIT_ROWS_BY_PLAN[plan.key].map((row) => ({
                    label: row.label,
                    cells: plan.tiers.map((t) => formatLimit(t.limits[row.key])),
                  })),
                  {
                    label: "Best for",
                    cells: plan.tiers.map((t) => t.pitch),
                  },
                ]}
              />
            </div>
          </section>
        ))}
      </div>

      {/* Trial */}
      <section className="osx-section">
        <div className="osx-wrap">
          <div className="osx-tint-ink rounded-[var(--os-radius-lg)] p-8 md:p-14 flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
            <div className="max-w-xl">
              <Eyebrow dot={false}>Start free</Eyebrow>
              <div className="mt-5"><p className="osx-h2 m-0" style={{ fontSize: "clamp(28px, 3.4vw, 44px)" }}>{PRICING_COPY.trialBanner}.</p></div>
              <p className="mt-4 mb-0 text-[14px]" style={{ color: "rgba(255,255,255,0.65)" }}>{PRICING_COPY.aiOverageNote}.</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row shrink-0">
              <Link href={PRICING_COPY.defaultStartCta.href} className="osx-btn osx-btn-light">
                {PRICING_COPY.defaultStartCta.label}
              </Link>
              <Link href={PRICING_COPY.enterpriseCta.href} className="osx-btn osx-btn-ghost-w">
                {PRICING_COPY.enterpriseCta.label}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
          <h2 className="osx-h2">
            <span className="osx-mute">Questions,</span>
            <br />
            answered.
          </h2>
          <Faq items={PRICING_FAQ.map((f) => ({ q: f.q, a: f.a }))} />
        </div>
      </section>

      <FinalCta />
    </div>
  );
}

function TierCard({
  tier,
  limitRows,
  planKey,
  tint,
}: {
  tier: PricingTier;
  limitRows: LimitRowSpec[];
  planKey: string;
  tint: string;
}) {
  const isEnterprise = tier.key === "enterprise";
  const packagingKey = packagingKeyFor(
    planKey as "management-only" | "development-only" | "bundle",
    tier.key,
  );
  // CTA encodes packaging_key + cycle so the trial flow can read both.
  const ctaMonthly = isEnterprise
    ? PRICING_COPY.enterpriseCta
    : {
        label: PRICING_COPY.defaultStartCta.label,
        href: `${PRICING_COPY.defaultStartCta.href}?packaging_key=${packagingKey}&cycle=monthly`,
      };
  const ctaAnnual = isEnterprise
    ? PRICING_COPY.enterpriseCta
    : {
        label: PRICING_COPY.defaultStartCta.label,
        href: `${PRICING_COPY.defaultStartCta.href}?packaging_key=${packagingKey}&cycle=annual`,
      };
  const annual = annualMonthly(tier.monthlyUsd);
  const ctaStyle = tier.highlight ? "osx-btn osx-btn-dark" : "osx-btn osx-btn-light";

  return (
    <article
      className="osx-card p-6 flex flex-col gap-5"
      style={tier.highlight ? { borderColor: "var(--os-ink)", boxShadow: "var(--os-shadow)" } : undefined}
      data-tier-highlight={tier.highlight ? "true" : undefined}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="osx-h3">{tier.name}</h3>
        {tier.highlight ? <span className="osx-chip osx-live">Recommended</span> : null}
      </div>

      <div className="flex items-baseline gap-1" data-price-stack="true">
        <span className="text-[44px] leading-none tracking-[-0.04em] font-medium group-data-[cycle=annual]:hidden" data-cycle-price="monthly">
          {formatPrice(tier.monthlyUsd)}
        </span>
        <span className="hidden text-[44px] leading-none tracking-[-0.04em] font-medium group-data-[cycle=annual]:inline" data-cycle-price="annual">
          {formatPrice(annual)}
        </span>
        {tier.monthlyUsd !== null ? <span className="osx-small">/mo</span> : null}
      </div>

      <p className="osx-body m-0">{tier.pitch}</p>

      <ul className={`m-0 list-none rounded-[14px] p-4 flex flex-col gap-2 ${tint}`}>
        {limitRows.map((row) => (
          <li key={row.label} className="flex items-center justify-between gap-2 text-[13.5px]">
            <span>{row.label}</span>
            <span className="font-medium tabular-nums">{formatLimit(tier.limits[row.key])}</span>
          </li>
        ))}
      </ul>

      <ul className="m-0 p-0 list-none flex flex-col gap-2.5">
        {tier.features.map((f) => (
          <li key={f} className="flex gap-3 text-[14px] leading-snug">
            <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: "var(--os-ink)" }} />
            <span>{f}</span>
          </li>
        ))}
      </ul>

      {/* Two CTAs rendered; the toggle hides one. Enterprise uses the same href for both. */}
      <Link
        href={ctaMonthly.href}
        data-cycle-cta="monthly"
        className={`${ctaStyle} mt-auto group-data-[cycle=annual]:!hidden`}
      >
        {ctaMonthly.label}
      </Link>
      <Link
        href={ctaAnnual.href}
        data-cycle-cta="annual"
        className={`${ctaStyle} mt-auto !hidden group-data-[cycle=annual]:!inline-flex`}
      >
        {ctaAnnual.label}
      </Link>
    </article>
  );
}

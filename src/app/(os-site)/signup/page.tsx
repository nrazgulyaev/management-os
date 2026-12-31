import type { Metadata } from "next";
import Link from "next/link";
import { SignupForm } from "@/components/signup/signup-form";
import { Eyebrow, TwoTone } from "@/components/os-site/primitives";
import { OS_ROUTES, SIGN_IN, type OsProduct } from "@/components/os-site/site-nav";
import { mappingByPackagingKey } from "@/lib/billing/marketing-mapping";
import { PRICING_PLANS } from "@/lib/marketing/pricing-tiers";
import { osPageMetadata } from "@/lib/os-site/metadata";

export const metadata: Metadata = osPageMetadata("/signup", {
  title: "Start a free trial",
  description: "Open your own Arconique OS workspace. 14 days free, no credit card.",
});

const PRODUCT_OF_PLAN = {
  "management-only": "mgmt",
  "development-only": "dev",
  bundle: "both",
} as const satisfies Record<string, OsProduct>;

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ product?: string; packaging_key?: string }>;
}) {
  const sp = await searchParams;
  // Coming from a price card: the card already says which system and plan.
  const picked = sp.packaging_key ? mappingByPackagingKey(sp.packaging_key) : null;
  const plan = picked ? PRICING_PLANS.find((p) => p.key === picked.planKind) : undefined;
  const tier = plan?.tiers.find((t) => t.key === picked?.tierKey);
  const product: OsProduct | undefined = picked
    ? PRODUCT_OF_PLAN[picked.planKind]
    : sp.product === "mgmt" || sp.product === "dev" || sp.product === "both"
      ? sp.product
      : undefined;

  return (
    <section className="pt-10 md:pt-16 pb-20">
      <div className="osx-wrap">
        <div className="flex flex-col items-start gap-6">
          <Eyebrow>Free trial</Eyebrow>
          <TwoTone as="h1" muted="14 days free." strong="No credit card." />
        </div>

        <div className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-[1.25fr_1fr] lg:gap-14">
          <SignupForm defaultProduct={product} />

          <aside className="flex flex-col gap-6">
            <div className="osx-tint-lemon rounded-[var(--os-radius)] p-7">
              <h2 className="osx-h3">What happens next</h2>
              <ol className="m-0 mt-6 p-0 list-none flex flex-col gap-5">
                {[
                  ["Your workspace opens", "Right after you press the button, already signed in."],
                  ["You try it with your own data", "Up to 3 villas, 2 projects and 5 people, with every Scale feature."],
                  ["On day 14 you decide", "Choose a plan, or the workspace becomes read-only. Nothing is charged and nothing is deleted."],
                ].map(([t, d], i) => (
                  <li key={t} className="flex gap-4">
                    <span className="osx-num shrink-0">{i + 1}</span>
                    <div>
                      <p className="m-0 font-medium text-[15px]">{t}</p>
                      <p className="m-0 mt-1 text-[14px] leading-relaxed" style={{ color: "var(--os-ink-2)" }}>{d}</p>
                    </div>
                  </li>
                ))}
              </ol>
              {plan && tier && tier.monthlyUsd !== null ? (
                <p className="m-0 mt-6 pt-5 text-[14px] leading-relaxed" style={{ borderTop: "1px solid rgba(20,20,20,0.14)" }}>
                  You looked at <strong className="font-medium">{plan.name}, {tier.name}</strong>, ${tier.monthlyUsd} a
                  month. You choose the plan at the end of the trial, not now.
                </p>
              ) : null}
            </div>
            <div className="osx-card p-7">
              <h2 className="osx-h3">Rather have us show you?</h2>
              <p className="osx-body mt-2 mb-5">Pick a time for a 30-minute walkthrough.</p>
              <Link href={OS_ROUTES.demo} className="osx-btn osx-btn-light">Book a demo</Link>
            </div>
            <p className="osx-body m-0 px-1">
              Already have an account? Log in to{" "}
              <a href={SIGN_IN[0].href} className="osx-link">{SIGN_IN[0].name}</a> or{" "}
              <a href={SIGN_IN[1].href} className="osx-link">{SIGN_IN[1].name}</a>.
            </p>
          </aside>
        </div>
      </div>
    </section>
  );
}

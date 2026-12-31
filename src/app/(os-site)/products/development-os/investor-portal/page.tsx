import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { PhoneShot, Shot } from "@/components/os-site/shot";
import {
  CtaPair,
  Eyebrow,
  FeatureRow,
  FinalCta,
  ScreenPanel,
  SectionHead,
  Stage,
  TintCard,
  TwoTone,
} from "@/components/os-site/primitives";
import { OS_ROUTES } from "@/components/os-site/site-nav";

export const metadata: Metadata = osPageMetadata("/products/development-os/investor-portal", {
  title: "Investor portal · Your investors see every cost until completion",
  description:
    "Give investors a live portal with their capital, every construction cost against the budget, site progress, capital calls, distributions and documents. Part of Development OS.",
});

export default function InvestorPortalPage() {
  return (
    <>
      {/* 1 · Hero */}
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1100px]">
            <Eyebrow>Investor portal · part of Development OS</Eyebrow>
            <TwoTone as="h1" muted="Your investors see" strong="every cost until completion." />
            <p className="osx-lead m-0">
              Give investors the transparency they ask for. Their capital, every payment against the
              budget, site progress and documents, available any time without emailing you.
            </p>
            <CtaPair product="dev" signIn />
          </div>
          <Stage photo="hillside" minHeight={640} className="mt-12" priority>
            <div className="absolute left-4 right-4 top-6 md:left-10 md:right-auto md:top-12 md:w-[600px] lg:w-[760px] osx-float">
              <Shot name="win-investor" sizes="(min-width: 768px) 760px, 200vw" priority className="osx-hero-shot" />
            </div>
            <div className="hidden md:block absolute right-10 bottom-10 osx-float-slow">
              <PhoneShot name="p-investor" width={260} priority />
            </div>
          </Stage>
        </div>
      </section>

      {/* 2 · What investors see */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="What an investor sees"
            muted="Six views."
            strong="One login."
            lead="Everything an investor would otherwise ask you for, laid out clearly."
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            <TintCard tint="sky" num={1} title="Capital and NAV" visual={<Shot name="i-capital" ratio={1.6} />}>
              Committed, drawn and remaining capital, with the current value of the share.
            </TintCard>
            <TintCard tint="lemon" num={2} title="Every project cost" visual={<Shot name="i-cost" ratio={1.6} />}>
              Budget, actual and committed by category, with the payments behind each number.
            </TintCard>
            <TintCard tint="sand" num={3} title="Construction progress" visual={<Shot name="i-project" ratio={1.6} />}>
              Phase progress and site photos from the people on site.
            </TintCard>
            <TintCard tint="paper" num={4} title="Capital calls" visual={<Shot name="i-next" ratio={1.6} />}>
              Each call, how much is due and what the money is for.
            </TintCard>
            <TintCard tint="sky" num={5} title="Distributions" visual={<Shot name="i-received" ratio={1.6} />}>
              Every payout with its date and the sale it came from.
            </TintCard>
            <TintCard tint="lemon" num={6} title="Documents and reports" visual={<Shot name="i-report" ratio={1.6} />}>
              Permits, drawings, contracts and the quarterly brief in one library.
            </TintCard>
          </div>
        </div>
      </section>

      {/* 3 · Costs deep dive */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap flex flex-col gap-24">
          <FeatureRow
            eyebrow="Full cost transparency"
            title="Not a summary. The actual ledger."
            body="Investors open the project costs page and see spending against the budget, line by line. When a number changes, they can see why."
            bullets={["Budget vs actual vs committed", "Each payment with date, vendor and amount", "Purchase orders shown as commitments before they are paid"]}
            screen={
              <ScreenPanel tint="sky" minHeight={440}>
                <div className="flex flex-col gap-4">
                  <Shot name="i-cost" />
                  <Shot name="i-activity" />
                </div>
              </ScreenPanel>
            }
          />
          <FeatureRow
            flip
            eyebrow="Co-ownership"
            title="Own a share of the units that have not sold."
            body="Unsold units can be co-owned by you and your investors in shares. When a unit sells, proceeds follow the shares, and each investor sees their part in the portal."
            bullets={["Shares per unit, visible to each investor", "Sale proceeds distributed by share", "Wallet balance and distribution history"]}
            screen={<ScreenPanel tint="sand" minHeight={380}><Shot name="i-wallet" /></ScreenPanel>}
          />
        </div>
      </section>

      {/* 4 · Access */}
      <section className="osx-section">
        <div className="osx-wrap">
          <FeatureRow
            eyebrow="Simple access"
            title="A login, not an onboarding project."
            body="You create the investor and send a welcome email. They sign in with their email and password and land on their own overview. They only ever see their own position."
            bullets={["Email and password sign-in", "Each investor sees only their own commitments", "Questions and document requests come through the portal"]}
            screen={
              <ScreenPanel tint="lemon" minHeight={360}>
                <Shot name="i-login" />
              </ScreenPanel>
            }
          />
        </div>
      </section>

      {/* 5 · Developer view */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <FeatureRow
            flip
            eyebrow="What you see as the developer"
            title="Control what investors see, and answer in one place."
            body="Manage which investors have access, record commitments and distributions, and handle their requests from Development OS. No second system to keep in sync."
            bullets={["Investors, commitments and capital calls", "Distributions and NAV", "Investor request inbox"]}
            screen={<ScreenPanel tint="sky" minHeight={360}><Shot name="d-investors" /></ScreenPanel>}
          />
        </div>
      </section>

      {/* 6 · Part of Dev OS */}
      <section className="osx-section">
        <div className="osx-wrap">
          <div className="osx-card p-8 md:p-12 flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="max-w-[640px]">
              <h2 className="osx-h2">
                <span className="osx-mute">The portal is part of</span>
                <br />
                Development OS.
              </h2>
              <p className="osx-body mt-4">
                It is included in every Development OS plan, so the costs you enter for the project are
                the costs investors see. No double entry.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href={OS_ROUTES.development} className="osx-btn osx-btn-dark">About Development OS</Link>
              <Link href={OS_ROUTES.pricing} className="osx-btn osx-btn-light">See pricing</Link>
            </div>
          </div>
        </div>
      </section>

      <FinalCta product="dev" muted="Show investors the numbers." strong="Book a 30-minute demo." />
    </>
  );
}

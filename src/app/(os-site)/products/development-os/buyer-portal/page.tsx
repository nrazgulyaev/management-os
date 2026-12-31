import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { PhoneShot, Shot } from "@/components/os-site/shot";
import {
  ComingSoon,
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

export const metadata: Metadata = osPageMetadata("/products/development-os/buyer-portal", {
  title: "Buyer portal · Payments, progress and documents for your buyers",
  description:
    "Each buyer sees their payment schedule, construction progress reports and contract documents in their own portal. Part of Development OS.",
});

export default function BuyerPortalPage() {
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1100px]">
            <Eyebrow>Buyer portal · part of Development OS</Eyebrow>
            <TwoTone as="h1" muted="Buyers always know" strong="what they paid and what is next." />
            <p className="osx-lead m-0">
              Give every buyer their payment schedule, progress reports from the site and their
              contract documents in one login. Fewer calls, fewer screenshots, fewer disputes.
            </p>
            <CtaPair product="dev" signIn />
          </div>
          <Stage photo="aerial" minHeight={640} className="mt-12" priority>
            <div className="absolute left-4 right-4 top-6 md:left-10 md:right-auto md:top-12 md:w-[600px] lg:w-[760px] osx-float">
              <Shot name="win-buyer" sizes="(min-width: 768px) 760px, 200vw" priority className="osx-hero-shot" />
            </div>
            <div className="hidden md:block absolute right-10 bottom-10 osx-float-slow">
              <PhoneShot name="p-buyer" width={260} priority />
            </div>
          </Stage>
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead eyebrow="What a buyer sees" muted="Three things they ask for," strong="always available." />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <TintCard tint="sky" num={1} title="Payment schedule" visual={<Shot name="b-list" ratio={1.17} />}>
              Each stage, the amount, the due date and what is already paid.
            </TintCard>
            <TintCard tint="sand" num={2} title="Construction progress" visual={<Shot name="b-report" ratio={1.17} />}>
              Reports with photos, published by your site team.
            </TintCard>
            <TintCard tint="lemon" num={3} title="Contract and documents" visual={<Shot name="b-plans" ratio={1.17} />}>
              The contract, receipts and project papers in one library.
            </TintCard>
          </div>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap flex flex-col gap-24">
          <FeatureRow
            eyebrow="Payments"
            title="Bank transfers, recorded and visible."
            body="Buyers pay by bank transfer. Your team records the payment against the schedule and the buyer sees it update. Overdue amounts are tracked on your side, per buyer."
            bullets={["Schedule per contract, for example 30/40/25/5", "Receipts attached to each payment", <span key="op" className="inline-flex items-center gap-2">Pay online by card <ComingSoon /></span>]}
            screen={<ScreenPanel tint="sky" minHeight={400}><div className="flex flex-col gap-4"><Shot name="b-nextpay" /><Shot name="b-list" /></div></ScreenPanel>}
          />
          <FeatureRow
            flip
            eyebrow="On the phone"
            title="Works where your buyers are."
            body="The portal is built for a phone screen. Overseas buyers check progress at night and the next payment at a glance."
            bullets={["Responsive on any device", "Next payment always on top", "Latest site update with a photo"]}
            screen={
              <ScreenPanel tint="lemon" minHeight={520}>
                <div className="flex justify-center"><PhoneShot name="p-buyer-pay" /></div>
              </ScreenPanel>
            }
          />
          <FeatureRow
            eyebrow="Identity and units"
            title="One buyer, one or more units."
            body="A buyer with several units sees all of them under one login. Identity documents are submitted in the portal and reviewed by your team."
            bullets={["Multiple units per buyer", "Identity document submission with review status", <span key="e" className="inline-flex items-center gap-2">Electronic signature <ComingSoon /></span>]}
            screen={
              <ScreenPanel tint="sand" minHeight={380}>
                <div className="flex justify-center"><PhoneShot name="p-buyer" /></div>
              </ScreenPanel>
            }
          />
        </div>
      </section>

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
                Included with your plan. The schedule your sales team sets is the schedule buyers see.
                Investors have their own portal too.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href={OS_ROUTES.development} className="osx-btn osx-btn-dark">About Development OS</Link>
              <Link href={OS_ROUTES.investorPortal} className="osx-btn osx-btn-light">Investor portal</Link>
            </div>
          </div>
        </div>
      </section>

      <FinalCta product="dev" muted="Keep buyers informed." strong="Book a 30-minute demo." />
    </>
  );
}

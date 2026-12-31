import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { PhoneShot, Shot } from "@/components/os-site/shot";
import {
  ComingSoon,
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

export const metadata: Metadata = osPageMetadata("/products/management-os/guest-experience", {
  title: "Guest app & direct booking · Check-in, house guide and concierge",
  description:
    "A guest app on the phone with online check-in, house guide, services and an AI concierge, plus a direct booking page for commission-free reservations. Part of Management OS.",
});

export default function GuestExperiencePage() {
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1000px]">
            <Eyebrow>Guest app & direct booking · part of Management OS</Eyebrow>
            <TwoTone as="h1" muted="From booking to check-out," strong="on the guest's phone." />
            <p className="osx-lead m-0">
              Guests check in online, find the house guide and ask for services from a link. You take
              direct bookings without paying channel commission.
            </p>
            <CtaPair product="mgmt" signIn />
          </div>
          <Stage photo="pool" minHeight={680} className="mt-12" priority>
            <div className="absolute left-1/2 top-8 -translate-x-1/2 md:left-16 md:translate-x-0 osx-float"><PhoneShot name="p-g-home" width={290} priority /></div>
            <div className="hidden md:block absolute right-10 top-20 w-[360px] lg:w-[640px] osx-float-slow"><Shot name="win-book" sizes="640px" priority /></div>
          </Stage>
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead eyebrow="Two parts" muted="One for before the booking," strong="one for the stay." />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <TintCard tint="sky" title="Direct booking" visual={<Shot name="win-book" ratio={1.31} />}>
              A booking page for each villa. Guests pick dates, see the price from your pricing rules and send a request.
            </TintCard>
            <TintCard tint="lemon" title="Guest app" visual={<div className="flex justify-center overflow-hidden h-[420px]"><PhoneShot name="p-g-guide" width={300} /></div>}>
              After booking, guests get a private link. No app store, no account.
            </TintCard>
          </div>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap flex flex-col gap-24">
          <FeatureRow
            eyebrow="Direct booking"
            title="Take bookings without channel commission."
            body={
              <>
                Prices come from your seasons and rules. A request puts a hold on the dates while your
                team confirms. Payments are recorded by your team, for example by bank transfer. <ComingSoon label="Online card payment coming soon" />
              </>
            }
            bullets={["Price calculated from pricing rules", "Time-limited hold on the dates", "Your team confirms and records payment"]}
            screen={<ScreenPanel tint="sky"><div className="mx-auto max-w-[360px]"><Shot name="g-price" /></div></ScreenPanel>}
          />
          <FeatureRow
            flip
            eyebrow="Check-in"
            title="Guests check in before they land."
            body="A short online form collects guest details and arrival time. Your team sees who is ready."
            bullets={["Online check-in form", "Arrival time and notes", "Door and Wi-Fi details shown at arrival"]}
            screen={<ScreenPanel tint="lemon" minHeight={560}><div className="flex justify-center"><PhoneShot name="p-g-checkin" /></div></ScreenPanel>}
          />
          <FeatureRow
            eyebrow="Services & requests"
            title="Extras guests can order in a tap."
            body="Breakfast, transfers, extra cleaning or a chef. Requests land with your concierge as tasks, so nothing gets lost in chat."
            bullets={["Service menu you define", "Requests become tasks for staff", "Emergency contacts always at hand"]}
            screen={<ScreenPanel tint="sand" minHeight={560}><div className="flex justify-center"><PhoneShot name="p-g-services" /></div></ScreenPanel>}
          />
          <FeatureRow
            flip
            eyebrow="AI concierge"
            title="Answers at any hour."
            body="Guests ask about the house, the area or breakfast. The concierge answers from your house guide and passes requests to your team."
            bullets={["Answers from your house guide", "Hands requests to your staff", "Your team stays in control"]}
            screen={<ScreenPanel tint="olive" minHeight={560}><div className="flex justify-center"><PhoneShot name="p-g-concierge" /></div></ScreenPanel>}
          />
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead eyebrow="For your company" muted="What your team gets" strong="from every stay." />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <TintCard tint="paper" title="Fewer messages">Door codes, Wi-Fi and house rules answered before guests ask.</TintCard>
            <TintCard tint="paper" title="Higher margin">Direct bookings keep the commission you would pay a channel.</TintCard>
            <TintCard tint="paper" title="One record">Check-in, requests and bookings sit on the same guest record.</TintCard>
          </div>
          <p className="osx-small mt-8">Included in <Link href={OS_ROUTES.management} className="osx-link">Management OS</Link>.</p>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap grid grid-cols-1 gap-12 lg:grid-cols-[1fr_2fr]">
          <TwoTone muted="Questions," strong="answered." />
          <Faq
            items={[
              { q: "Do guests need to install an app?", a: "No. They open a private link on their phone." },
              { q: "Can guests pay online by card?", a: "Not yet. Your team records payments, for example bank transfers. Online card payments are coming." },
              { q: "Does the AI concierge make bookings?", a: "It answers questions and sends requests to your team. Staff stay in control." },
              { q: "Can I use my own branding?", a: "The guest pages show your villa names and house guide. Ask us in the demo about branding options." },
            ]}
          />
        </div>
      </section>
      <FinalCta product="mgmt" />
    </>
  );
}

import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { OwnerPortalMock } from "@/components/os-site/mock-screens";
import {
  OccupancyByMonthMock,
  OwnerDocsInboxMock,
  OwnerStaysMock,
  PayoutsMock,
  StatementMock,
} from "@/components/os-site/pages/mgmt-mocks";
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

export const metadata: Metadata = osPageMetadata("/products/management-os/owner-portal", {
  title: "Owner portal · Statements, bookings and payouts for villa owners",
  description:
    "Give every villa owner a portal with their calendar, monthly statements, owner stays, payouts and documents. Part of Management OS.",
});

export default function OwnerPortalPage() {
  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1000px]">
            <Eyebrow>Owner portal · part of Management OS</Eyebrow>
            <TwoTone as="h1" muted="Owners see their villa," strong="not your spreadsheets." />
            <p className="osx-lead m-0">
              A private space for every owner with bookings, monthly statements, payouts, stays and
              documents. They check it themselves. You answer fewer messages.
            </p>
            <CtaPair product="mgmt" signIn />
          </div>
          <Stage photo="hillside" minHeight={640} className="mt-12" priority>
            <div className="absolute left-4 right-4 top-6 md:left-10 md:right-auto md:top-10 md:w-[440px] osx-float"><OwnerPortalMock /></div>
            <div className="hidden md:block absolute right-10 bottom-10 w-[400px] osx-float-slow"><StatementMock /></div>
          </Stage>
        </div>
      </section>

      {/* What the owner sees */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="What owners see"
            muted="Everything about their villa,"
            strong="in one login."
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            <TintCard tint="lemon" title="Statements" visual={<div className="max-h-[260px] overflow-hidden"><StatementMock /></div>}>
              Monthly statements with revenue, fees and costs. Download as PDF.
            </TintCard>
            <TintCard tint="sky" title="Payouts" visual={<PayoutsMock />}>
              Every payout with its date and status.
            </TintCard>
            <TintCard tint="sand" title="Bookings & stays" visual={<OwnerStaysMock />}>
              Guest bookings on the calendar. Request your own stay.
            </TintCard>
            <TintCard tint="paper" title="Revenue & occupancy" visual={<OccupancyByMonthMock />}>
              Occupancy and nightly rate by month.
            </TintCard>
            <TintCard tint="paper" title="Documents & inbox" visual={<OwnerDocsInboxMock />}>
              Agreements, certificates and messages from your manager.
            </TintCard>
          </div>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap flex flex-col gap-24">
          <FeatureRow
            eyebrow="Statements"
            title="Clear numbers, every month."
            body="Statements are built from real bookings, fees and costs, so owners can trace each line. Your team reviews and approves before the owner sees it."
            bullets={["Revenue, channel fees, management fee and costs", "PDF download for the owner's records", "Approval before release"]}
            screen={<ScreenPanel tint="lemon"><StatementMock /></ScreenPanel>}
          />
          <FeatureRow
            flip
            eyebrow="Owner stays"
            title="Owners book their own time."
            body="Owners request stays from their calendar. Your team approves them, and the dates are blocked for guests."
            bullets={["Request from the portal", "Approval by your team", "Blocks the villa calendar"]}
            screen={<ScreenPanel tint="sky"><OwnerStaysMock /></ScreenPanel>}
          />
        </div>
      </section>

      {/* How owners are invited + what company sees */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead eyebrow="Setup" muted="Invite an owner" strong="in three steps." />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <TintCard tint="paper" num={1} title="Add the owner">Create the owner and link them to their villas and share.</TintCard>
            <TintCard tint="paper" num={2} title="Send the invitation">The owner gets an email link and sets a password.</TintCard>
            <TintCard tint="paper" num={3} title="They are in">Statements, bookings and documents appear in their portal.</TintCard>
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 mt-5">
            <TintCard tint="olive" title="What your company controls">
              Which villas each owner sees, which statements are released and which documents are shared. Owners never see other owners.
            </TintCard>
            <TintCard tint="sand" title="What your team saves">
              No more monthly emailed spreadsheets and no more “where is my payout?” messages.
            </TintCard>
          </div>
          <p className="osx-small mt-8">
            The owner portal is included in <Link href={OS_ROUTES.management} className="osx-link">Management OS</Link>.
          </p>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap grid grid-cols-1 gap-12 lg:grid-cols-[1fr_2fr]">
          <TwoTone muted="Questions," strong="answered." />
          <Faq
            items={[
              { q: "Can owners see other owners' villas?", a: "No. Each owner sees only the villas linked to them." },
              { q: "Who approves statements?", a: "Your team. Owners see a statement once you release it." },
              { q: "Do owners need to install anything?", a: "No. The portal works in any browser on a phone or computer." },
              { q: "Can owners download statements?", a: "Yes. Each statement is available as a PDF." },
            ]}
          />
        </div>
      </section>
      <FinalCta product="mgmt" />
    </>
  );
}

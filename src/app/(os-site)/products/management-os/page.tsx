import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import {
  ActivityFeedMock,
  AiAnswerMock,
  MgmtDashboardMock,
  NightsGridMock,
  OwnerPortalMock,
} from "@/components/os-site/mock-screens";
import {
  BookingListMock,
  ChannelsMock,
  GuestJourneyMock,
  MaintenanceMock,
  PayrollMock,
  PricingRulesMock,
  RolesMock,
  SetupStepsMock,
  StatementMock,
  TurnoverBoardMock,
} from "@/components/os-site/pages/mgmt-mocks";
import {
  ComingSoon,
  CompareTable,
  CtaPair,
  Eyebrow,
  Faq,
  FeatureRow,
  FinalCta,
  No,
  ScreenPanel,
  SectionHead,
  Stage,
  TintCard,
  TwoTone,
  Yes,
  Window,
} from "@/components/os-site/primitives";
import { OS_ROUTES } from "@/components/os-site/site-nav";

export const metadata: Metadata = osPageMetadata("/products/management-os", {
  title: "Management OS · Run every villa, booking and payout in one place",
  description:
    "Management OS is software for villa management companies: bookings and pricing, housekeeping and turnovers, maintenance, guests, owner statements and payouts — with a login for every role.",
});

export default function ManagementOsPage() {
  return (
    <>
      {/* 1 · Hero */}
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1200px]">
            <Eyebrow>Management OS</Eyebrow>
            <TwoTone as="h1" muted="Every villa, booking and payout" strong="in one place." />
            <p className="osx-lead m-0">
              Software for villa management companies. Run bookings, housekeeping, maintenance, guests
              and owner statements from one system, and give owners, guests and staff their own login.
            </p>
            <CtaPair product="mgmt" signIn />
          </div>
          <Stage photo="courtyard" minHeight={640} className="mt-12" priority>
            <div className="absolute left-4 right-4 top-6 md:left-10 md:right-auto md:top-10 md:w-[560px] osx-float">
              <MgmtDashboardMock />
            </div>
            <div className="hidden md:block absolute right-10 bottom-10 w-[380px] osx-float-slow">
              <Window title="Next 14 nights · 5 villas"><div className="p-4"><NightsGridMock /></div></Window>
            </div>
          </Stage>
        </div>
      </section>

      {/* 2 · Pain -> solution */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="Why teams switch"
            muted="Spreadsheets, WhatsApp and five tools"
            strong="become one system."
            lead="Most villa teams track bookings in one place, cleaning in a chat, costs in a sheet and owner reports by hand. Management OS puts it all on one record per villa."
          />
          <CompareTable
            columns={["", "Spreadsheets & chats", "Generic PMS", "Management OS"]}
            highlight={3}
            caption="Management OS compared with spreadsheets and a generic property management system"
            rows={[
              { label: "Bookings and pricing rules", cells: [<No key="a" />, <Yes key="b" />, <Yes key="c" />] },
              { label: "Housekeeping and turnovers", cells: [<No key="a" />, "Basic", <Yes key="c" />] },
              { label: "Maintenance and stock", cells: [<No key="a" />, "Basic", <Yes key="c" />] },
              { label: "Owner statements and payouts", cells: ["By hand", "Add-on", <Yes key="c" />] },
              { label: "Owner portal", cells: [<No key="a" />, "Add-on", <Yes key="c" />] },
              { label: "Staff app with role logins", cells: [<No key="a" />, "Rare", <Yes key="c" />] },
              { label: "Indonesia payroll", cells: ["By hand", <No key="b" />, <Yes key="c" />] },
            ]}
          />
        </div>
      </section>

      {/* 3 · Today across your villas */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap grid grid-cols-1 items-center gap-12 lg:grid-cols-2">
          <div className="flex flex-col gap-6">
            <TwoTone muted="Today across your villas," strong="in one feed." />
            <p className="osx-lead m-0">
              Arrivals, finished turnovers, new tickets, statements and payouts. Your team and your
              owners stop asking “what is the status?”.
            </p>
          </div>
          <ActivityFeedMock />
        </div>
      </section>

      {/* 4 · Modules */}
      <section className="osx-section">
        <div className="osx-wrap flex flex-col gap-24">
          <SectionHead
            eyebrow="Modules"
            muted="Everything a management company does,"
            strong="in the same place."
          />

          <FeatureRow
            eyebrow="Bookings & calendar"
            title="One calendar for every villa."
            body="See availability across the portfolio, take direct bookings and keep pricing consistent with rules instead of edits."
            bullets={[
              "Calendar grid with arrivals, in-house guests and departures",
              "Pricing rules, seasons, minimum stays and long-stay discounts",
              "Direct bookings from your own booking page",
            ]}
            screen={<ScreenPanel tint="sky"><div className="flex flex-col gap-4"><BookingListMock /><PricingRulesMock /></div></ScreenPanel>}
          />

          <FeatureRow
            flip
            eyebrow="Channels"
            title="Share your calendar with the booking sites."
            body={
              <>
                Export a private iCal link per villa and paste it into Airbnb, Booking.com or Vrbo so
                a direct booking blocks the dates there. Two-way sync with the channels is on the roadmap.
              </>
            }
            badge={<ComingSoon label="Two-way sync coming soon" />}
            bullets={["Private calendar link per villa, revocable at any time", "Direct bookings and manual blocks included, guest data left out"]}
            screen={<ScreenPanel tint="lemon" minHeight={340}><ChannelsMock /></ScreenPanel>}
          />

          <FeatureRow
            eyebrow="Housekeeping & turnovers"
            title="Turnovers that run on time."
            body="Each checkout becomes a turnover with a cleaner, a checklist and a window before the next arrival. Staff work from the Field app."
            bullets={[
              "Editable turnover window per company, for example 11:00 to 14:00",
              "Checklists with photos and an inspection step",
              "Unassigned turnovers are flagged before the guest arrives",
            ]}
            screen={<ScreenPanel tint="olive"><TurnoverBoardMock /></ScreenPanel>}
          />

          <FeatureRow
            flip
            eyebrow="Maintenance & tasks"
            title="Tickets, contractors and stock."
            body="Staff report issues from the Field app with photos. Managers assign contractors, track purchases and keep an eye on linen and supplies."
            bullets={["Maintenance tickets with priority and status", "Procurement and inventory per villa", "Contractors and recurring tasks"]}
            screen={<ScreenPanel tint="sand"><MaintenanceMock /></ScreenPanel>}
          />

          <FeatureRow
            eyebrow="Guests"
            title="A guest journey your team does not have to chase."
            body="Guests get a link with online check-in, the house guide, services and an AI concierge. Your team sees every request in one place."
            bullets={["Check-in form before arrival", "House guide, Wi-Fi and house rules", "Service requests and an AI concierge"]}
            screen={<ScreenPanel tint="sky"><GuestJourneyMock /></ScreenPanel>}
          />
          <p className="m-0 -mt-16">
            <Link href={OS_ROUTES.guestApp} className="osx-link">See the guest app and direct booking</Link>
          </p>

          <FeatureRow
            flip
            eyebrow="Owners"
            title="Statements owners can read."
            body="Monthly statements are generated from bookings, fees and costs. Owners review them in their portal, request stays and see payouts."
            bullets={["Owner shares and management fee settings", "Statements as PDF, with approval and payout tracking", "A portal for each owner, no spreadsheets by email"]}
            screen={<ScreenPanel tint="lemon"><StatementMock /></ScreenPanel>}
          />

          <FeatureRow
            eyebrow="Finance & payroll"
            title="Payments, fees and Indonesian payroll."
            body={
              <>
                Record guest payments and bank transfers, track commissions and run payroll for your
                Indonesian team. Online card payments are planned. <ComingSoon label="Card payments coming soon" />
              </>
            }
            bullets={["Payments recorded manually or by bank transfer", "Payroll for Indonesia", "Payouts to owners from approved statements"]}
            screen={<ScreenPanel tint="sky"><PayrollMock /></ScreenPanel>}
          />

          <FeatureRow
            flip
            eyebrow="Team"
            title="A login for every role."
            body="Villa managers, booking managers, housekeepers, security and concierges each see only what they need."
            bullets={["Villa manager, booking manager, housekeeper, security, concierge", "Two-factor sign-in for office staff", "Invite people by email in a few clicks"]}
            screen={<ScreenPanel tint="sand"><RolesMock /></ScreenPanel>}
          />
        </div>
      </section>

      {/* 5 · Owner portal */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <div className="osx-tint-lemon rounded-[var(--os-radius-lg)] p-8 md:p-14 grid grid-cols-1 items-center gap-10 lg:grid-cols-2">
            <div className="flex flex-col gap-6">
              <Eyebrow dot={false}>Owner portal</Eyebrow>
              <TwoTone muted="Owners see bookings," strong="statements and payouts." />
              <p className="osx-lead m-0">
                Every owner gets a branded space with their villa calendar, monthly statements, stays
                and documents. Fewer calls. More trust.
              </p>
              <Link href={OS_ROUTES.ownerPortal} className="osx-btn osx-btn-dark self-start">Explore the owner portal →</Link>
            </div>
            <div className="max-w-[460px] w-full justify-self-center"><OwnerPortalMock /></div>
          </div>
        </div>
      </section>

      {/* 6 · AI */}
      <section className="osx-section">
        <div className="osx-wrap grid grid-cols-1 items-center gap-12 lg:grid-cols-2">
          <div className="flex flex-col gap-6">
            <Eyebrow dot={false}>AI assistant</Eyebrow>
            <TwoTone muted="Reports and answers," strong="without the spreadsheet." />
            <p className="osx-lead m-0">
              Daily digests of what changed, plus plain-language answers drawn from your own bookings,
              costs and tickets.
            </p>
            <Link href={OS_ROUTES.ai} className="osx-link self-start">How AI works in Arconique OS</Link>
          </div>
          <Stage photo="pool" minHeight={420}>
            <div className="absolute inset-x-5 bottom-5 md:left-auto md:right-8 md:bottom-8 md:w-[420px] osx-float"><AiAnswerMock /></div>
          </Stage>
        </div>
      </section>

      {/* 7 · Setup in 4 steps */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap grid grid-cols-1 items-center gap-12 lg:grid-cols-2">
          <div>
            <SectionHead eyebrow="Getting started" muted="Set up in four steps," strong="not four weeks." />
            <ol className="m-0 p-0 list-none flex flex-col gap-4">
              {[
                ["Company", "Name, currency and time zone."],
                ["Villas", "Add your properties or import them."],
                ["Team", "Invite managers and staff."],
                ["Roles", "Choose what each person sees."],
              ].map(([t, b], i) => (
                <li key={t} className="flex gap-4 items-start">
                  <span className="osx-num shrink-0">{i + 1}</span>
                  <div>
                    <div className="text-[17px] font-medium">{t}</div>
                    <div className="osx-body">{b}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <ScreenPanel tint="sky"><SetupStepsMock /></ScreenPanel>
        </div>
      </section>

      {/* 8 · Integrations, honest */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead eyebrow="Integrations" muted="What works today," strong="and what is coming." />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <TintCard tint="paper" title="Available now">
              <ul className="m-0 p-0 list-none flex flex-col gap-2">
                <li>Direct booking page</li>
                <li>iCal calendar export per villa</li>
                <li>WhatsApp messaging</li>
                <li>Bank transfer tracking</li>
              </ul>
            </TintCard>
            <TintCard tint="lemon" title="Coming soon">
              <ul className="m-0 p-0 list-none flex flex-col gap-2">
                <li>Airbnb and Booking.com two-way sync <ComingSoon /></li>
                <li>Online card payments <ComingSoon /></li>
                <li>E-signature for contracts <ComingSoon /></li>
              </ul>
            </TintCard>
            <TintCard tint="sky" title="Tell us what you need">
              Using a tool we should connect to? Tell us in the demo and we will add it to the roadmap.
            </TintCard>
          </div>
        </div>
      </section>

      {/* 9 · Pricing */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <div className="osx-tint-sky rounded-[var(--os-radius-lg)] p-8 md:p-14 flex flex-col md:flex-row md:items-center md:justify-between gap-8">
            <div className="flex flex-col gap-4 max-w-[620px]">
              <TwoTone muted="Four plans," strong="priced by villas and users." />
              <p className="osx-body m-0">Start with a 14-day free trial. Pick a plan that fits the size of your portfolio and move up when you grow.</p>
            </div>
            <Link href={OS_ROUTES.pricing} className="osx-btn osx-btn-dark">See Management OS pricing →</Link>
          </div>
        </div>
      </section>

      {/* 10 · FAQ */}
      <section className="osx-section">
        <div className="osx-wrap grid grid-cols-1 gap-12 lg:grid-cols-[1fr_2fr]">
          <TwoTone muted="Questions," strong="answered." />
          <Faq
            items={[
              { q: "Does Management OS sync with Airbnb and Booking.com?", a: "Not yet. You can export a private iCal link per villa so direct bookings block dates on those sites. Two-way sync is coming soon." },
              { q: "Can guests pay by card online?", a: "Not yet. Payments are recorded by your team, for example bank transfers. Online card payments are planned." },
              { q: "Can my staff use it on their phones?", a: "Yes. The Field app works on any phone and keeps your work when the signal drops." },
              { q: "Do owners get their own access?", a: "Yes. Each owner has a login to the owner portal with statements, bookings, stays, payouts and documents." },
              { q: "Is it built for Indonesia?", a: "It was built by a villa operator in Bali. It includes Indonesian payroll and works with local currency." },
              { q: "How long does setup take?", a: "Guided Setup walks you through company, villas, team and roles. Most teams start with one villa the same day." },
            ]}
          />
        </div>
      </section>

      <FinalCta product="mgmt" />
    </>
  );
}

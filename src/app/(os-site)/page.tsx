import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  ActivityFeedMock,
  AiAnswerMock,
  ConstructionMock,
  FieldPhoneMock,
  GuestPhoneMock,
  InvestorPortalMock,
  MgmtDashboardMock,
  MiniRing,
  OwnerPortalMock,
  PaymentScheduleMock,
  SalesCabinetMock,
} from "@/components/os-site/mock-screens";
import {
  CtaPair,
  Eyebrow,
  FinalCta,
  SectionHead,
  Stage,
  TintCard,
  TwoTone,
} from "@/components/os-site/primitives";
import { WaysIn } from "@/components/os-site/ways-in";
import { OS_ROUTES, PORTALS } from "@/components/os-site/site-nav";
import { PRICING_PLANS } from "@/lib/marketing/pricing-tiers";

export const metadata: Metadata = osPageMetadata("/", {
  title: { absolute: "Arconique OS · Software to build, sell and run villas" },
  description:
    "Two operating systems for property teams: Management OS for villa management companies and Development OS for developers — with portals for owners, investors, buyers, guests and staff.",
});

export const dynamic = "force-dynamic";

export default async function OsHomePage() {
  // The platform host hands off to the super-admin console.
  const product = (await headers()).get("x-product");
  if (product === "platform") redirect("/platform");

  const fromPrice = PRICING_PLANS.map((p) => ({
    name: p.name,
    tagline: p.tagline,
    price: p.tiers.find((t) => t.monthlyUsd !== null)?.monthlyUsd ?? null,
    key: p.key,
  }));

  return (
    <>
      {/* 1 · Hero */}
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1180px]">
            <Eyebrow>Built by a villa developer and operator in Bali</Eyebrow>
            <TwoTone as="h1" muted="Build villas. Sell them. Run them." strong="One operating system." />
            <p className="osx-lead m-0">
              Arconique OS gives developers and management companies one place for construction costs,
              sales, investors, bookings, housekeeping and owner payouts — with a portal for everyone
              you work with.
            </p>
            <CtaPair signIn />
          </div>

          <Stage photo="coast" minHeight={640} className="mt-12" priority>
            <div className="absolute left-4 right-4 top-6 md:left-10 md:right-auto md:top-12 md:w-[560px] osx-float">
              <MgmtDashboardMock />
            </div>
            <div className="hidden md:block absolute right-10 bottom-10 w-[400px] osx-float-slow">
              <SalesCabinetMock />
            </div>
          </Stage>
        </div>
      </section>

      <WaysIn />

      {/* 2 · Built by an operator */}
      <section className="osx-section-tight">
        <div className="osx-wrap grid grid-cols-1 gap-8 md:grid-cols-[1fr_2fr] md:items-center">
          <p className="text-[15px] font-medium m-0">Why trust it with your portfolio?</p>
          <p className="text-[22px] md:text-[26px] leading-[1.3] tracking-[-0.02em] m-0">
            We build and manage villas ourselves. Every screen in Arconique OS runs our own projects
            first — <span className="osx-mute">so the workflows come from real sites, real owners and real guests.</span>
          </p>
        </div>
      </section>

      {/* 3 · Choose your product */}
      <section className="osx-section" aria-labelledby="pick">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="Two products"
            muted="Start where you are."
            strong={<span id="pick">Grow into the rest.</span>}
          />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ProductCard
              href={OS_ROUTES.management}
              who="I manage villas"
              name="Management OS"
              tint="osx-tint-sky"
              points={["Bookings, calendar and pricing rules", "Housekeeping, maintenance and stock", "Owner statements and payouts"]}
              screen={<MgmtDashboardMock compact />}
            />
            <ProductCard
              href={OS_ROUTES.development}
              who="I develop projects"
              name="Development OS"
              tint="osx-tint-sand"
              points={["Budget, BOQ and every construction cost", "Sales CRM, unit map and payment plans", "Investor capital, calls and distributions"]}
              screen={<SalesCabinetMock />}
            />
          </div>
        </div>
      </section>

      {/* 4 · Build → Sell → Run */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <SectionHead
            eyebrow="The full villa lifecycle"
            muted="From land to the first guest."
            strong="Without switching systems."
            action={<Link href={OS_ROUTES.bundle} className="osx-btn osx-btn-light">See the bundle →</Link>}
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <TintCard
              tint="lemon"
              num={1}
              title="Build"
              visual={<ConstructionMock />}
            >
              Budget, BOQ, purchase orders, site reports and QA — every cost tracked against the plan.
            </TintCard>
            <TintCard tint="sky" num={2} title="Sell" visual={<PaymentScheduleMock />}>
              Leads, reservations, contracts and staged payment plans, with a live map of every unit.
            </TintCard>
            <TintCard tint="olive" num={3} title="Run" visual={<OccupancyVisual />}>
              Bookings, turnovers, maintenance, guests and monthly owner statements.
            </TintCard>
          </div>
          <p className="osx-small mt-6 text-center">
            Finished villas move from Development OS into Management OS with one handover — units, owners and documents carry over.
          </p>
        </div>
      </section>

      {/* 5 · Portals */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="Portals included"
            muted="Everyone you work with"
            strong="gets their own login."
            lead="Owners, investors, buyers, guests and staff see exactly their part — no spreadsheets sent by email, no WhatsApp screenshots."
          />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <PortalCard href={OS_ROUTES.ownerPortal} title="Owner portal" body="Statements, bookings, stays and payouts." tint="osx-tint-lemon">
              <div className="scale-[0.92] origin-top"><OwnerPortalMock /></div>
            </PortalCard>
            <PortalCard href={OS_ROUTES.investorPortal} title="Investor portal" body="Every construction cost, every share, every distribution." tint="osx-tint-sky">
              <div className="scale-[0.92] origin-top"><InvestorPortalMock /></div>
            </PortalCard>
            <div className="grid grid-cols-1 gap-5">
              <PortalCard href={OS_ROUTES.guestApp} title="Guest app" body="Check-in, house guide and services on the phone." tint="osx-tint-sand" phone={<GuestPhoneMock />} />
              <PortalCard href={OS_ROUTES.fieldApp} title="Field app" body="Turnovers, checklists and tasks for staff." tint="osx-card" phone={<FieldPhoneMock />} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2 mt-6">
            {PORTALS.map((p) => (
              <Link key={p.href} href={p.href} className="osx-chip hover:opacity-80">
                {p.label} →
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* 6 · AI */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap grid grid-cols-1 items-center gap-12 lg:grid-cols-2">
          <div className="flex flex-col gap-6">
            <Eyebrow dot={false}>AI built in</Eyebrow>
            <TwoTone muted="Ask anything" strong="about your portfolio." />
            <p className="osx-lead m-0">
              Daily digests, anomaly alerts and plain-language answers drawn from your own bookings,
              costs and tickets — with the sources shown.
            </p>
            <Link href={OS_ROUTES.ai} className="osx-link self-start">How AI works in Arconique OS</Link>
          </div>
          <Stage photo="courtyard" minHeight={460}>
            <div className="absolute inset-x-5 bottom-5 md:left-auto md:right-8 md:bottom-8 md:w-[420px] osx-float">
              <AiAnswerMock />
            </div>
          </Stage>
        </div>
      </section>

      {/* 7 · Security */}
      <section className="osx-section">
        <div className="osx-wrap">
          <div className="osx-card p-8 md:p-12 grid grid-cols-1 gap-10 lg:grid-cols-[1.2fr_2fr] lg:items-center">
            <div className="flex flex-col gap-5">
              <TwoTone muted="Your data," strong="walled off." />
              <Link href={OS_ROUTES.security} className="osx-link self-start">Security & data</Link>
            </div>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
              {[
                ["Company isolation", "Every record belongs to one company; every query is scoped to it."],
                ["Roles and permissions", "Villa managers, housekeepers, finance and investors each see their part."],
                ["Two-factor sign-in", "MFA for your team, with throttling on failed attempts."],
                ["Encrypted credentials", "Payment, bank and channel keys are encrypted at rest."],
              ].map(([t, b]) => (
                <div key={t}>
                  <div className="text-[16px] font-medium">{t}</div>
                  <p className="osx-body m-0 mt-1.5">{b}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 8 · Pricing teaser */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <SectionHead
            eyebrow="Pricing"
            muted="Simple monthly plans."
            strong="14-day free trial."
            action={<Link href={OS_ROUTES.pricing} className="osx-btn osx-btn-light">Compare plans →</Link>}
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {fromPrice.map((p, i) => (
              <Link
                key={p.key}
                href={`${OS_ROUTES.pricing}#${p.key.replace(/-only$/, "")}`}
                className={`${["osx-tint-sky", "osx-tint-sand", "osx-tint-ink"][i]} rounded-[var(--os-radius)] p-7 flex flex-col gap-10 min-h-[240px] transition-transform hover:-translate-y-1`}
              >
                <div>
                  <div className="text-[20px] font-medium">{p.name}</div>
                  <div className="text-[14px] mt-1.5" style={{ opacity: 0.7 }}>{p.tagline}</div>
                </div>
                <div className="mt-auto flex items-end justify-between gap-3">
                  <span>
                    <span className="text-[13px]" style={{ opacity: 0.7 }}>from</span>
                    <span className="block text-[44px] leading-none tracking-[-0.04em] font-medium">
                      ${p.price}
                      <span className="text-[15px] tracking-normal" style={{ opacity: 0.7 }}>/mo</span>
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-[22px]">→</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* 9 · Live feed band */}
      <section className="osx-section">
        <div className="osx-wrap grid grid-cols-1 items-center gap-12 lg:grid-cols-2">
          <div className="flex flex-col gap-6">
            <TwoTone muted="Everything that happened today," strong="in one feed." />
            <p className="osx-lead m-0">
              Check-ins, finished turnovers, maintenance tickets, statements and payouts — your team
              and your owners stop asking “what’s the status?”.
            </p>
          </div>
          <ActivityFeedMock />
        </div>
      </section>

      <FinalCta />
    </>
  );
}

/* ---------- local pieces ---------- */

function ProductCard({
  href,
  who,
  name,
  tint,
  points,
  screen,
}: {
  href: string;
  who: string;
  name: string;
  tint: string;
  points: string[];
  screen: React.ReactNode;
}) {
  return (
    <Link href={href} className={`${tint} group rounded-[var(--os-radius-lg)] p-7 md:p-10 flex flex-col gap-8 overflow-hidden transition-transform hover:-translate-y-1`}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-[14px] font-medium" style={{ opacity: 0.65 }}>{who}</div>
          <div className="text-[34px] md:text-[42px] leading-none tracking-[-0.04em] font-medium mt-2">{name}</div>
        </div>
        <span aria-hidden="true" className="osx-btn osx-btn-dark osx-btn-sm">Explore →</span>
      </div>
      <ul className="m-0 p-0 list-none flex flex-col gap-2.5">
        {points.map((p) => (
          <li key={p} className="flex gap-3 text-[15.5px]">
            <span aria-hidden="true">✓</span>
            {p}
          </li>
        ))}
      </ul>
      <div className="-mb-16 md:-mb-24 translate-y-2 transition-transform group-hover:translate-y-0">{screen}</div>
    </Link>
  );
}

function PortalCard({
  href,
  title,
  body,
  tint,
  children,
  phone,
}: {
  href: string;
  title: string;
  body: string;
  tint: string;
  children?: React.ReactNode;
  phone?: React.ReactNode;
}) {
  if (phone) {
    return (
      <Link href={href} className={`${tint} rounded-[var(--os-radius)] p-6 flex gap-5 overflow-hidden min-h-[230px] transition-transform hover:-translate-y-1`}>
        <div className="flex flex-col gap-2 min-w-0">
          <div className="osx-h3">{title}</div>
          <p className="osx-body m-0">{body}</p>
          <span className="osx-link self-start mt-auto text-[14px]">Learn more</span>
        </div>
        <div className="shrink-0 -mb-40 scale-[0.62] origin-top-right -ml-16">{phone}</div>
      </Link>
    );
  }
  return (
    <Link href={href} className={`${tint} rounded-[var(--os-radius)] p-6 flex flex-col gap-5 overflow-hidden transition-transform hover:-translate-y-1`}>
      <div>
        <div className="osx-h3">{title}</div>
        <p className="osx-body m-0 mt-1.5">{body}</p>
      </div>
      <div className="-mb-12">{children}</div>
    </Link>
  );
}

function OccupancyVisual() {
  return (
    <div className="rounded-[18px] p-4 flex items-center gap-4" style={{ background: "rgba(255,255,255,0.1)" }} aria-hidden="true">
      <MiniRing pct={78} size={92} label="78%" sub="occupied" dark />
      <div className="flex-1 flex flex-col gap-2 text-[12px]">
        {[
          ["Arrivals today", "6"],
          ["Turnovers done", "4 / 5"],
          ["Statements sent", "12"],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between">
            <span style={{ opacity: 0.7 }}>{k}</span>
            <span className="font-medium">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

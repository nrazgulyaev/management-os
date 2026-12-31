import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import Link from "next/link";
import {
  CashForecastMock,
  ConstructionMock,
  InvestorPortalMock,
  PaymentScheduleMock,
  SalesCabinetMock,
} from "@/components/os-site/mock-screens";
import {
  AgentsMock,
  CapitalCallsMock,
  CollectionsMock,
  CostCategoriesMock,
  DocumentsMock,
  HandoverMock,
  LifecycleMock,
  PricingRulesMock,
  ProcurementMock,
  SiteReportMock,
} from "@/components/os-site/pages/dev-mocks";
import {
  CompareTable,
  CtaPair,
  Eyebrow,
  Faq,
  FeatureRow,
  FinalCta,
  ScreenPanel,
  SectionHead,
  Stage,
  TwoTone,
  Yes,
  No,
} from "@/components/os-site/primitives";
import { OS_ROUTES } from "@/components/os-site/site-nav";
import { PRICING_PLANS, PRICING_COPY } from "@/lib/marketing/pricing-tiers";

export const metadata: Metadata = osPageMetadata("/products/development-os", {
  title: "Development OS · From land to handover",
  description:
    "Software for villa developers: budget and BOQ, construction, sales CRM, payment plans, investors and handover to management, in one system.",
});

export default function DevelopmentOsPage() {
  const dev = PRICING_PLANS.find((p) => p.key === "development-only");
  const tiers = dev?.tiers ?? [];

  return (
    <>
      {/* 1 · Hero */}
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-7 max-w-[1100px]">
            <Eyebrow>Development OS</Eyebrow>
            <TwoTone as="h1" muted="From land to handover," strong="every cost, sale and investor in one place." />
            <p className="osx-lead m-0">
              Plan the budget, run the site, sell the units and report to investors, without Excel,
              email attachments and WhatsApp threads.
            </p>
            <CtaPair product="dev" signIn />
          </div>
          <Stage photo="aerial" minHeight={640} className="mt-12" priority>
            <div className="absolute left-4 right-4 top-6 md:left-10 md:right-auto md:top-12 md:w-[470px] osx-float">
              <SalesCabinetMock />
            </div>
            <div className="hidden md:block absolute right-10 top-16 w-[340px] osx-float-slow">
              <ConstructionMock />
            </div>
            <div className="hidden md:block absolute right-28 bottom-10 w-[330px] osx-float">
              <CashForecastMock />
            </div>
          </Stage>
        </div>
      </section>

      {/* 2 · Lifecycle */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="One project, five stages"
            muted="Follow a project"
            strong="from parcel to keys."
            lead="Every stage lives in the same project record, so the budget you set is the budget your investors see."
          />
          <LifecycleMock />
        </div>
      </section>

      {/* 3 · Modules */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap flex flex-col gap-24">
          <FeatureRow
            eyebrow="Projects & land"
            title="Every parcel, permit and drawing in one file."
            body="Keep land, permits, drawings and contracts attached to the project, not buried in shared drives. Your team and your investors open the same current version."
            bullets={["Projects with parcels and unit types", "Permits, drawings and specifications", "Document library with version dates"]}
            screen={<ScreenPanel tint="lemon"><DocumentsMock title="Project documents" /></ScreenPanel>}
          />
          <FeatureRow
            flip
            eyebrow="Budget & BOQ"
            title="Know what you planned, spent and already ordered."
            body="Build the budget from a bill of quantities. Purchase orders count as commitments the moment they go out, so you see the true position before the invoice arrives."
            bullets={["Budget vs actual vs committed, by category", "Procurement from request to purchase order to invoice", "Cash forecast for the next 30, 60 and 90 days"]}
            screen={
              <ScreenPanel tint="sky" minHeight={440}>
                <div className="flex flex-col gap-4">
                  <CostCategoriesMock title="Budget · by category" />
                  <ProcurementMock />
                </div>
              </ScreenPanel>
            }
          />
          <FeatureRow
            eyebrow="Construction"
            title="See the site without driving to it."
            body="Schedule, daily site reports with photos, quality checks and safety records in one place. Contractors get their own portal for orders and invoices."
            bullets={["Construction schedule with phase progress", "Site reports with photos", "QA/QC checks and safety log", "Vendor portal for orders and invoices"]}
            screen={
              <ScreenPanel tint="sand" minHeight={440}>
                <div className="flex flex-col gap-4">
                  <SiteReportMock />
                  <ConstructionMock />
                </div>
              </ScreenPanel>
            }
          />
          <FeatureRow
            flip
            eyebrow="Sales CRM"
            title="From lead to signed contract, on a live unit map."
            body="Track leads, take reservations and record contracts. Pricing rules apply floor, view and early-bird adjustments, so every quote follows the same logic."
            bullets={["Leads, reservations and contracts", "Project pricing rules", "Unit inventory map: sold, reserved, available"]}
            screen={
              <ScreenPanel tint="ink" minHeight={440}>
                <div className="flex flex-col gap-4">
                  <SalesCabinetMock />
                  <PricingRulesMock />
                </div>
              </ScreenPanel>
            }
          />
          <FeatureRow
            eyebrow="Payments & collections"
            title="Payment plans that chase themselves."
            body="Set a schedule per contract, for example 30/40/25/5, and see who has paid, who is due and who is late. Buyers pay by bank transfer and you record each payment against the schedule."
            bullets={["Staged payment schedules and invoices", "Due and overdue tracking per buyer", "Bank transfers recorded by your team"]}
            screen={
              <ScreenPanel tint="paper" minHeight={440}>
                <div className="flex flex-col gap-4">
                  <PaymentScheduleMock />
                  <CollectionsMock />
                </div>
              </ScreenPanel>
            }
          />
          <FeatureRow
            flip
            eyebrow="Investors"
            title="Capital calls, distributions and a portal they actually use."
            body="Record commitments, call capital in rounds, distribute sale proceeds and show each investor their position. Investors log in to their own portal and see every construction cost."
            bullets={[
              "Commitments, capital calls and distributions",
              "NAV and capital ledger per investor",
              <>Investor portal with all project costs. <Link href={OS_ROUTES.investorPortal} className="osx-link">See how it works</Link></>,
            ]}
            screen={
              <ScreenPanel tint="sky" minHeight={440}>
                <div className="flex flex-col gap-4">
                  <CapitalCallsMock />
                  <InvestorPortalMock />
                </div>
              </ScreenPanel>
            }
          />
          <FeatureRow
            eyebrow="Agents & marketing"
            title="Pay agents on contracts, not on promises."
            body="Register agents, attach them to deals and see commissions as contracts are recorded. Marketing leads flow into the same pipeline."
            bullets={["Agent register and commission tracking", "Lead sources in one pipeline", "Executive dashboard across projects"]}
            screen={<ScreenPanel tint="lemon"><AgentsMock /></ScreenPanel>}
          />
        </div>
      </section>

      {/* 4 · Investor portal */}
      <section className="osx-section">
        <div className="osx-wrap">
          <div className="osx-tint-ink rounded-[var(--os-radius-lg)] p-8 md:p-14 grid grid-cols-1 items-center gap-12 lg:grid-cols-2">
            <div className="flex flex-col gap-6">
              <Eyebrow dot={false}>Investor portal</Eyebrow>
              <h2 className="osx-h2">
                <span style={{ color: "rgba(255,255,255,0.5)" }}>Your investors see</span>
                <br />
                every cost until completion.
              </h2>
              <p className="text-[17px] leading-relaxed m-0" style={{ color: "rgba(255,255,255,0.72)" }}>
                Not a quarterly PDF. A live portal with the capital ledger, every payment against the
                budget, site progress and documents. Fewer questions, more trust, easier next raise.
              </p>
              <Link href={OS_ROUTES.investorPortal} className="osx-btn osx-btn-light self-start">See the investor portal →</Link>
            </div>
            <div className="osx-float-slow"><InvestorPortalMock /></div>
          </div>
        </div>
      </section>

      {/* 5 · Buyer portal */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <FeatureRow
            eyebrow="Buyer portal"
            title="Buyers see their payments, their build and their papers."
            body="Each buyer gets a login with their payment schedule, progress reports from the site and their contract documents. The questions stop landing in your WhatsApp."
            bullets={[<>Payment schedule with next amount due</>, "Progress reports", "Contract and documents"]}
            screen={<ScreenPanel tint="sand" minHeight={380}><PaymentScheduleMock /></ScreenPanel>}
          />
          <div className="mt-8">
            <Link href={OS_ROUTES.buyerPortal} className="osx-link">Explore the buyer portal</Link>
          </div>
        </div>
      </section>

      {/* 6 · Handover */}
      <section className="osx-section">
        <div className="osx-wrap">
          <FeatureRow
            flip
            eyebrow="Handover to Management OS"
            title="Finished villas move on without re-typing."
            body="When a villa is done, hand it over to a Management OS company. Villa details and owner shares move across, and the receiving administrator accepts before anything is created."
            bullets={["One handover per villa, with the owner split", "Nothing is created until the receiving company accepts", <>Run both products as one. <Link href={OS_ROUTES.bundle} className="osx-link">See the bundle</Link></>]}
            screen={<ScreenPanel tint="olive" minHeight={420}><HandoverMock /></ScreenPanel>}
          />
        </div>
      </section>

      {/* 7 · Compare */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <SectionHead eyebrow="Compare" muted="Excel, accountant and WhatsApp" strong="or Development OS." />
          <CompareTable
            columns={["", "Excel + WhatsApp", "Development OS"]}
            highlight={2}
            caption="Spreadsheets compared with Development OS"
            rows={[
              { label: "Budget, actual and committed in one view", cells: [<No key="a" />, <Yes key="b" />] },
              { label: "Investors see costs without asking", cells: [<No key="a" />, <Yes key="b" />] },
              { label: "Payment plans with overdue tracking", cells: ["Manual", <Yes key="b" />] },
              { label: "Live unit map and pricing rules", cells: [<No key="a" />, <Yes key="b" />] },
              { label: "Site photos tied to the project", cells: ["Chat threads", <Yes key="b" />] },
              { label: "Handover to property management", cells: ["Re-type everything", <Yes key="b" />] },
            ]}
          />
        </div>
      </section>

      {/* 8 · Pricing */}
      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="Pricing"
            muted="Plans by number of projects."
            strong={PRICING_COPY.trialBanner}
            action={<Link href={OS_ROUTES.pricing} className="osx-btn osx-btn-light">Compare all plans →</Link>}
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-4">
            {tiers.map((t) => (
              <div key={t.key} className={`${t.highlight ? "osx-tint-ink" : "osx-card"} rounded-[var(--os-radius)] p-6 flex flex-col gap-4`}>
                <div className="text-[18px] font-medium">{t.name}</div>
                <div className="text-[40px] leading-none tracking-[-0.04em] font-medium">
                  {t.monthlyUsd === null ? "Custom" : `$${t.monthlyUsd}`}
                  {t.monthlyUsd === null ? null : <span className="text-[14px] tracking-normal" style={{ opacity: 0.6 }}>/mo</span>}
                </div>
                <p className="text-[13.5px] m-0" style={{ opacity: 0.72 }}>{t.pitch}</p>
                <div className="text-[13px] mt-auto" style={{ opacity: 0.85 }}>
                  {typeof t.limits.projects === "number" ? `${t.limits.projects} active ${t.limits.projects === 1 ? "project" : "projects"}` : "Custom projects"}
                  {" · "}
                  {typeof t.limits.users === "number" ? `${t.limits.users} users` : "custom users"}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 9 · FAQ */}
      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap max-w-[860px]">
          <SectionHead eyebrow="FAQ" muted="Questions" strong="developers ask." />
          <Faq
            items={[
              { q: "Can buyers pay online by card?", a: "Not yet. Buyers pay by bank transfer and your team records each payment against the schedule. Online payment is planned." },
              { q: "Are contracts signed electronically?", a: "Contracts are generated and recorded in the system. Electronic signature is not available yet." },
              { q: "Do investors see all construction costs?", a: "Yes. The investor portal shows every project cost against the budget, together with documents and site progress." },
              { q: "Can I run several projects?", a: "Yes. The number of active projects depends on your plan, from one on Starter to custom on Enterprise." },
              { q: "What happens to a finished villa?", a: "Hand it over to a Management OS company. Villa details and owner shares carry across once the receiving administrator accepts." },
            ]}
          />
        </div>
      </section>

      <FinalCta product="dev" muted="See your project in it." strong="Book a 30-minute demo." />
    </>
  );
}

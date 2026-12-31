import type { Metadata } from "next";
import { osPageMetadata } from "@/lib/os-site/metadata";
import { Shot } from "@/components/os-site/shot";
import {
  CompareTable,
  Eyebrow,
  FinalCta,
  ScreenPanel,
  SectionHead,
  TintCard,
  TwoTone,
} from "@/components/os-site/primitives";
import { PRICING_COPY, PRICING_PLANS } from "@/lib/marketing/pricing-tiers";

export const metadata: Metadata = osPageMetadata("/ai", {
  title: "AI in Arconique OS · Digests, risk radar, cost analyst",
  description:
    "AI agents that read your own villa and project data: daily and monthly digests, a risk radar for construction, cost analysis and guest concierge replies. AI calls are included in every plan.",
});

const AGENTS = [
  {
    tint: "sky" as const,
    title: "Daily and monthly digests",
    body: "A daily summary of what changed across your portfolio, and a monthly executive digest for construction projects, delivered without anyone building a report.",
  },
  {
    tint: "lemon" as const,
    title: "Risk radar",
    body: "A weekly scan of Development OS projects that flags schedule slippage and budget variance before they become surprises.",
  },
  {
    tint: "sand" as const,
    title: "QS cost analyst",
    body: "Explains why a cost line moved against budget, codes incoming invoices and parses supplier quotes, so your quantity surveyor reviews instead of retypes.",
  },
  {
    tint: "paper" as const,
    title: "Guest concierge",
    body: "Answers routine guest questions, such as Wi-Fi, recommendations and towels, and escalates real problems to your staff inbox instead of replying itself.",
  },
  {
    tint: "paper" as const,
    title: "Owner intelligence",
    body: "Prepares owner-facing insight from bookings and statements, and flags statement anomalies before a statement goes out.",
  },
  {
    tint: "paper" as const,
    title: "Pricing and cash flow",
    body: "Pricing recommendations for your calendar, and a cash-flow forecast that warns when a project is heading for a short runway.",
  },
];

export default function AiPage() {
  const allowance = PRICING_PLANS.map((p) => ({
    name: p.name,
    rows: p.tiers.map((t) => t.limits.aiCalls),
  }));
  const tiers = PRICING_PLANS[0].tiers.map((t) => t.name);

  return (
    <>
      <section className="pt-10 md:pt-16">
        <div className="osx-wrap">
          <div className="flex flex-col items-start gap-6 max-w-[900px]">
            <Eyebrow>AI in Arconique OS</Eyebrow>
            <TwoTone as="h1" muted="AI on your own numbers." strong="Not a chatbot on the side." />
            <p className="osx-lead m-0">
              The agents work on the bookings, costs, statements and messages already in your workspace. You see every run, what it used and what it produced.
            </p>
          </div>
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap grid grid-cols-1 items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <div>
            <h2 className="osx-h2">
              <span className="osx-mute">Every run is visible.</span>
              <br />
              Nothing happens in the dark.
            </h2>
            <p className="osx-body mt-6 max-w-[520px]">
              Agents are switched on per workspace. A runs page lists every execution, and a usage page shows how many AI calls you have used against your plan. The assistant drafts a reply or a repair, and nothing is sent or created until a person says yes.
            </p>
          </div>
          <ScreenPanel tint="sky">
            <div className="flex flex-col gap-4"><Shot name="m-request" /><Shot name="m-reply" /></div>
          </ScreenPanel>
        </div>
      </section>

      <section className="osx-section" style={{ background: "#fff" }}>
        <div className="osx-wrap">
          <SectionHead eyebrow="What the agents do" muted="Work that used to need" strong="a person with a spreadsheet." />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {AGENTS.map((a, i) => (
              <TintCard key={a.title} tint={a.tint} num={i + 1} title={a.title}>
                {a.body}
              </TintCard>
            ))}
          </div>
        </div>
      </section>

      <section className="osx-section">
        <div className="osx-wrap">
          <SectionHead
            eyebrow="AI calls per month"
            muted="Included in every plan."
            strong="Pay only if you go over."
            lead={`${PRICING_COPY.aiOverageNote}. Prefer your own provider account? Per-workspace model API keys are supported, and calls billed there do not count against your plan.`}
          />
          <CompareTable
            caption="Included AI calls per month by plan"
            columns={["Plan", ...tiers]}
            highlight={2}
            rows={allowance.map((a) => ({
              label: a.name,
              cells: a.rows.map((v) => (typeof v === "number" ? v.toLocaleString() : "Custom")),
            }))}
          />
        </div>
      </section>

      <FinalCta muted="See the agents on sample data." strong="Book a 30-minute demo." />
    </>
  );
}

import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { ValueLine } from "@/components/portal/portal-blocks";
import { AiHead } from "@/components/ai/ai-head";
import { answers, dollars } from "@/components/ai/words";
import { getTokenUsageView } from "@/features/ai-agents/agent-detail-queries";
import { assistantName } from "@/features/ai-agents/plain-names";

export const metadata = { title: "What the assistants cost" };
export const dynamic = "force-dynamic";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const usd = (minor: bigint) => Number(minor) / 100;

export default async function AiTokenUsagePage() {
  const view = await getTokenUsageView().catch(() => null);
  const months = view?.history ?? [];
  const now = new Date();
  // The counter keeps a row only for months with answers: the newest row may be an old month.
  const here = months.find((m) => m.year === now.getUTCFullYear() && m.month === now.getUTCMonth() + 1);
  const by = [...(view?.agentBreakdown ?? [])].sort((a, b) => b.costUsd - a.costUsd || b.runs - a.runs);
  const total = months.reduce((n, m) => n + usd(m.totalCostUsdMinor), 0);

  return (
    <div className="work">
      <AiHead on="/dashboard/ai/usage" title="What it costs" lead="You pay for every answer by its length. Sums are in US dollars, the way AI companies bill." />
      {months.length === 0 && by.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="Nothing spent yet">
          The sum appears after the first answer of an assistant.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "This month", value: dollars(here ? usd(here.totalCostUsdMinor) : 0), sub: answers(here?.totalRuns ?? 0) }}
            rest={[
              { label: "Today", value: dollars(here ? usd(here.todayCostUsdMinor) : 0), sub: answers(here?.todayRuns ?? 0) },
              { label: "One answer", value: here?.totalRuns ? dollars(usd(here.totalCostUsdMinor) / here.totalRuns) : "None yet", sub: "on average this month" },
              { label: months.length < 12 ? "Since the start" : "In 12 months", value: dollars(total), sub: `${months.length} ${months.length === 1 ? "month" : "months"}` },
            ]}
          />
          <div className={months.length > 1 ? "ai-cost" : "case-stack"}>
            {months.length > 1 && (
              <WorkCard title="Month by month">
                <ValueLine label="Cost" points={[...months].reverse().map((m) => ({ label: MONTHS[m.month - 1] ?? "", value: usd(m.totalCostUsdMinor), display: dollars(usd(m.totalCostUsdMinor)) }))} />
              </WorkCard>
            )}
            <WorkCard title="Who spent it" note="This month">
              {by.length === 0 ? (
                <p className="case-none">Nobody this month.</p>
              ) : (
                <ul className="money-lines">
                  {by.map((b) => (
                    <li key={b.assistantKey}>
                      <div>
                        <b>
                          <Link href={`/dashboard/ai/runs?agent=${encodeURIComponent(b.assistantKey)}`}>{assistantName(b.assistantKey)}</Link>
                        </b>
                        <small>{answers(b.runs)}</small>
                      </div>
                      <span>{dollars(b.costUsd)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </WorkCard>
          </div>
        </>
      )}
    </div>
  );
}

import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { AiHead } from "@/components/ai/ai-head";
import { asked, came, ended } from "@/components/ai/words";
import { getAnswerStats } from "@/features/ai-agents/agent-detail-queries";
import { assistantName } from "@/features/ai-agents/plain-names";
import { listAssistantRuns } from "@/features/ai/operations-copilot/service";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "What the assistants did" };
export const dynamic = "force-dynamic";

const LIMIT = 100;

export default async function AIRunsPage({ searchParams }: { searchParams: Promise<{ agent?: string }> }) {
  const agent = (await searchParams).agent?.trim() || "";
  const [runs, stats] = await Promise.all([listAssistantRuns({ limit: LIMIT, assistantKey: agent || undefined }), getAnswerStats().catch(() => null)]);
  const keys = Object.entries(stats?.byKey ?? {})
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k)
    .slice(0, 5);
  if (agent && !keys.includes(agent)) keys.push(agent);

  return (
    <div className="work">
      <AiHead on="/dashboard/ai/runs" title="What they did" lead="Every answer of every assistant: what was asked, what came out, what it cost." />
      {runs.length === 0 && !agent ? (
        <WorkEmpty photo="villa-hillside" title="No answers yet">
          The first question to an assistant, or the first day briefing, appears here.
        </WorkEmpty>
      ) : (
        <WorkCard
          title={agent ? assistantName(agent) : "Answers"}
          count={runs.length < LIMIT ? runs.length : undefined}
          note={runs.length === LIMIT ? `The last ${LIMIT}` : undefined}
          aside={
            <nav className="work-seg" aria-label="Which assistant">
              {["", ...keys].map((k) => (
                <Link key={k} href={k ? `?agent=${encodeURIComponent(k)}` : "?"} scroll={false} aria-current={k === agent ? "page" : undefined}>
                  {k ? assistantName(k) : "Everybody"}
                </Link>
              ))}
            </nav>
          }
        >
          {runs.length === 0 ? (
            <p className="case-none">This assistant has not answered yet.</p>
          ) : (
            <ul className="stays runs">
              {runs.map((r) => {
                const question = asked(r.inputSummary);
                return (
                  <li key={r.id}>
                    <div className="who">
                      <Link href={`/dashboard/ai/runs/${r.id}`}>{assistantName(r.assistantKey)}</Link>
                      <small>{r.runType === "scheduled" ? "by itself, on schedule" : "asked by a person"}</small>
                    </div>
                    <div className="said">
                      <span className="one-line">{came(r.outputSummary) ?? question ?? "Nothing was written"}</span>
                      {question && came(r.outputSummary) && <small>{question}</small>}
                    </div>
                    <StateDot tone={ended(r.status).tone}>{ended(r.status).label}</StateDot>
                    <span className="at">{stayMoment(r.createdAt)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}

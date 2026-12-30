import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkLinks } from "@/components/dashboard/work-page";
import { AiHead } from "@/components/ai/ai-head";
import { AskButton } from "@/components/ai/ask-assistant";
import { answers, asked, came, CAN, dollars, ended, RISK } from "@/components/ai/words";
import { getAnswerStats } from "@/features/ai-agents/agent-detail-queries";
import { listAgentsForCabinet, type AiAgentCard } from "@/features/ai-agents/ai-hub-cabinet-queries";
import { ASSISTANT_WORDS, assistantName } from "@/features/ai-agents/plain-names";
import type { ConfigurableAgentKey } from "@/features/ai-agents/agent-config-keys";
import { toHyphenated } from "@/features/ai-agents/registry";
import { getLatestOperationsSummary, listAssistantRuns } from "@/features/ai/operations-copilot/service";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listAiDrafts } from "@/lib/ai/drafts/review";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "AI assistants" };
export const dynamic = "force-dynamic";

/** Shared places the assistants use, nobody to talk to. */
const NOT_A_PERSON = ["inbox", "memory"];

const linkOf = (a: AiAgentCard) => (a.phase === "platform" ? `/dashboard/ai/runs?agent=${encodeURIComponent(a.agentKey)}` : `/dashboard/ai/${toHyphenated(a.agentKey)}`);
const wordsOf = (a: AiAgentCard) => ASSISTANT_WORDS[a.agentKey as ConfigurableAgentKey] ?? { name: a.displayName, does: a.description };
const cut = (text: string, at: number) => (text.length > at ? `${text.slice(0, text.lastIndexOf(" ", at))}…` : text);

export default async function AiHubPage() {
  const org = await requireOrgId().catch(() => null);
  const [agents, stats, runs, briefing, drafts, ctx] = await Promise.all([
    listAgentsForCabinet().catch(() => []),
    getAnswerStats().catch(() => null),
    listAssistantRuns({ limit: 6 }).catch(() => []),
    getLatestOperationsSummary().catch(() => null),
    org ? listAiDrafts(org, { kinds: ["maintenance_ticket", "thread_reply"] }).catch(() => []) : [],
    getCurrentUserContext(),
  ]);
  const canAsk = hasPermission(ctx, "ai.run");
  const all = agents.filter((a) => !NOT_A_PERSON.includes(a.agentKey));
  const answering = (a: AiAgentCard) => a.status === "live" || a.status === "dry_run";
  const on = all.filter((a) => a.isLive);
  const sorted = [...all].sort((a, b) => Number(answering(b)) - Number(answering(a)));
  const people = all.filter((a) => answering(a) && a.phase !== "platform").map((a) => ({ code: toHyphenated(a.agentKey), name: wordsOf(a).name }));
  const waiting = drafts.filter((d) => d.status === "pending");
  const risk = briefing && RISK[briefing.riskLevel];

  return (
    <div className="work">
      <AiHead
        on="/dashboard/ai"
        title="AI assistants"
        lead="They read, count and write drafts. Nothing goes to a guest or an owner from here without your yes."
        actions={canAsk && people.length > 0 ? <AskButton people={people} /> : undefined}
      />
      <FigureStrip
        lead={{ label: "Working now", value: `${on.length} of ${all.length}`, share: all.length ? on.length / all.length : 0, sub: on.length > 0 ? "answer when asked" : "none is connected yet" }}
        rest={[
          { label: "Answers", value: (stats?.month ?? 0).toLocaleString("en-US"), sub: "in 30 days" },
          { label: "Cost", value: dollars(stats?.costUsd ?? 0), sub: "in 30 days" },
          { label: "Did not work", value: String(stats?.notDone ?? 0), sub: "in 30 days", tone: stats?.notDone ? "danger" : undefined },
        ]}
      />
      <div className="ai-top">
        <section className="work-card ai-brief">
          <small>{briefing ? `Day briefing, ${stayMoment(briefing.createdAt)}` : "Day briefing"}</small>
          <h2>{briefing ? briefing.title : "No briefing yet"}</h2>
          <p>{briefing ? cut(briefing.executiveSummary, 320) : "It gathers arrivals, tasks, stock and double bookings of the day in a few lines. It works without an AI account too."}</p>
          <footer>
            {risk && <StateDot tone={risk.tone}>{risk.label}</StateDot>}
            <Link href="/dashboard/ai/operations">{briefing ? "Read the briefing" : "Make the first one"}</Link>
          </footer>
        </section>
        <section className="work-card ai-wait">
          <small>Wait for your yes</small>
          <h2>{waiting.length === 0 ? "Nothing waits" : `${waiting.length} ${waiting.length === 1 ? "draft" : "drafts"}`}</h2>
          {waiting.length === 0 ? (
            <p>Drafts of repairs and replies come here first. Only you decide what happens to them.</p>
          ) : (
            <ul>
              {waiting.slice(0, 3).map((d) => (
                <li key={d.id}>{d.summary}</li>
              ))}
            </ul>
          )}
          <footer>
            <Link href="/dashboard/ai-drafts">{waiting.length === 0 ? "Earlier drafts" : "Look at them"}</Link>
          </footer>
        </section>
      </div>
      <WorkCard title="Assistants" count={all.length} aside={hasPermission(ctx, "users.write") ? <Link href="/dashboard/settings/ai-agents">Settings</Link> : undefined}>
        <ul className="stays helpers">
          {sorted.map((a) => {
            const w = wordsOf(a);
            const n = stats?.byKey[a.agentKey] ?? 0;
            return (
              <li key={a.agentKey} data-off={answering(a) ? undefined : ""}>
                <div className="who">
                  <Link href={linkOf(a)}>{w.name}</Link>
                </div>
                <p className="said">{w.does}</p>
                <StateDot tone={CAN[a.status].tone}>{CAN[a.status].label}</StateDot>
                <span className="at">{n > 0 ? `${answers(n)} in 30 days` : a.lastRealRunAt ? `last on ${stayMoment(a.lastRealRunAt)}` : "no answers yet"}</span>
              </li>
            );
          })}
        </ul>
      </WorkCard>
      {runs.length > 0 && (
        <WorkCard title="Lately" aside={<Link href="/dashboard/ai/runs">Everything they did</Link>}>
          <ul className="stays runs">
            {runs.map((r) => (
              <li key={r.id}>
                <div className="who">
                  <Link href={`/dashboard/ai/runs/${r.id}`}>{assistantName(r.assistantKey)}</Link>
                </div>
                <p className="said one-line">{came(r.outputSummary) ?? asked(r.inputSummary) ?? "Nothing was written"}</p>
                <StateDot tone={ended(r.status).tone}>{ended(r.status).label}</StateDot>
                <span className="at">{stayMoment(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
      <WorkLinks
        label="Next to this"
        links={[
          { href: "/dashboard/concierge", label: "Chats with guests" },
          { href: "/dashboard/inbox", label: "Inbox" },
        ]}
      />
    </div>
  );
}

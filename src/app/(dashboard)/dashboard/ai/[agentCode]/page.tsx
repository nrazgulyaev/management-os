import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { AskAssistant, SwitchButton, type Said } from "@/components/ai/ask-assistant";
import { answers, asked, came, CAN, dollars, ended } from "@/components/ai/words";
import { getAgentEnabledState, listRunsForAgent } from "@/features/ai-agents/agent-detail-queries";
import { resolveAgentReadiness } from "@/features/ai-agents/agent-readiness";
import { ASSISTANT_WORDS, assistantName } from "@/features/ai-agents/plain-names";
import type { ConfigurableAgentKey } from "@/features/ai-agents/agent-config-keys";
import { MGMT_AGENT_CODES } from "@/features/ai-agents/registry";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "AI assistant" };
export const dynamic = "force-dynamic";

export function generateStaticParams() {
  return MGMT_AGENT_CODES.map((agentCode) => ({ agentCode }));
}

/** Why the box is closed. Empty when the assistant answers. */
const CLOSED: Partial<Record<keyof typeof CAN, string>> = {
  off: "Switch the assistant on to ask it.",
  no_key: "There is no AI account yet, so it cannot answer. Add one in its settings.",
  not_in_plan: "This assistant is not in your plan.",
};

export default async function AgentDetailPage({ params }: { params: Promise<{ agentCode: string }> }) {
  const { agentCode } = await params;
  if (!(MGMT_AGENT_CODES as readonly string[]).includes(agentCode)) notFound();
  const org = await requireOrgId();
  const [enabled, history, ctx] = await Promise.all([getAgentEnabledState(agentCode), listRunsForAgent(agentCode, 12).catch(() => ({ runs: [], total: 0 })), getCurrentUserContext()]);
  const key = enabled.assistantKey;
  const words = ASSISTANT_WORDS[key as ConfigurableAgentKey];
  const name = assistantName(key);
  const status = (await resolveAgentReadiness(org, [key])).get(key)?.status ?? "off";
  const said: Said[] = [...history.runs]
    .slice(0, 6)
    .reverse()
    .flatMap((r) => {
      const q = asked(r.inputSummary);
      const a = came(r.outputSummary);
      return a ? [...(q ? [{ id: `${r.id}-q`, mine: true, text: q, at: r.createdAt }] : []), { id: r.id, mine: false, text: a, at: r.createdAt }] : [];
    });
  const canSet = hasPermission(ctx, "users.write") && enabled.configurable;
  const canAsk = hasPermission(ctx, "ai.run");
  const last = history.runs[0];

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/ai">Assistants</Link>
        <span>{name}</span>
      </nav>
      <section className="case">
        <div className="body">
          <div className="top">
            <div>
              <h1>{name}</h1>
              <p>
                <StateDot tone={CAN[status].tone}>{CAN[status].label}</StateDot>
              </p>
            </div>
            <div className="sum">
              <b>{answers(history.total)}</b>
              <span>{last ? `last ${stayMoment(last.createdAt)}` : "nobody has asked it yet"}</span>
            </div>
          </div>
          {words && <p className="chat-ask">{words.does}.</p>}
          {canSet && status !== "not_in_plan" && (
            <div className="acts">
              <SwitchButton agentKey={key} on={enabled.enabled} name={name} />
              <Link className="btn btn-ghost" href={`/dashboard/settings/ai-agents/${key}`}>
                Settings
              </Link>
            </div>
          )}
        </div>
      </section>
      <div className={history.runs.length > 0 ? "chat-page" : "case-stack"}>
        <WorkCard title={said.length > 0 ? "Conversation" : "Ask it"}>
          <AskAssistant key={status} code={agentCode} name={name} before={said} off={canAsk ? CLOSED[status] : "Your role reads the answers but does not ask."} />
        </WorkCard>
        {history.runs.length > 0 && (
          <WorkCard title="Earlier answers" aside={<Link href={`/dashboard/ai/runs?agent=${key}`}>All</Link>}>
            <ul className="chat-asks">
              {history.runs.slice(0, 6).map((r) => (
                <li key={r.id}>
                  <Link className="one-line" href={`/dashboard/ai/runs/${r.id}`}>{asked(r.inputSummary) ?? came(r.outputSummary) ?? ended(r.status).label}</Link>
                  <small>
                    {stayMoment(r.createdAt)}
                    {r.totalCostUsd != null && `, ${dollars(Number(r.totalCostUsd))}`}
                  </small>
                  {ended(r.status).tone !== "ok" && <StateDot tone={ended(r.status).tone}>{ended(r.status).label}</StateDot>}
                </li>
              ))}
            </ul>
          </WorkCard>
        )}
      </div>
    </div>
  );
}

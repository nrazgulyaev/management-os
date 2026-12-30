import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { asked, came, dollars, ended } from "@/components/ai/words";
import { DataView } from "@/components/ui/data-view";
import { getRunPayload } from "@/features/ai-agents/agent-detail-queries";
import { assistantName } from "@/features/ai-agents/plain-names";
import { getAssistantRunDetail } from "@/features/ai/operations-copilot/service";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Answer of an assistant" };
export const dynamic = "force-dynamic";

/** What the assistant looked at, in the words of the menu. */
const LOOKED: Record<string, string> = {
  getOperationsMetrics: "Figures of the day",
  listOperationTasks: "Tasks of the team",
  listBookingConflicts: "Double bookings",
  listLowStockItems: "Things running low",
  listJobRuns: "Automatic jobs",
  listCalendarFeeds: "Calendar links",
  listServiceRequests: "Requests of guests",
  listMaintenanceTickets: "Repairs",
};

export default async function AIRunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [{ run, toolCalls }, money, ctx] = await Promise.all([getAssistantRunDetail(id), getRunPayload(id).catch(() => null), getCurrentUserContext()]);
  if (!run) notFound();
  const name = assistantName(run.assistantKey);
  const state = ended(run.status);
  const question = asked(run.inputSummary);
  const answer = came(run.outputSummary);
  const opened = toolCalls.filter((c) => c.status === "success").length;
  const canSave = hasPermission(ctx, "ai.run");

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/ai">Assistants</Link>
        <Link href="/dashboard/ai/runs">What they did</Link>
        <span>{name}</span>
      </nav>
      <section className="case">
        <div className="body">
          <div className="top">
            <div>
              <h1>{name}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
              </p>
            </div>
            <div className="sum">
              <b>{stayMoment(run.createdAt)}</b>
              <span>{run.runType === "scheduled" ? "by itself, on schedule" : "asked by a person"}</span>
            </div>
          </div>
          <dl className="case-facts">
            <div>
              <dt>Cost</dt>
              <dd>{money?.totalCostUsd != null ? dollars(Number(money.totalCostUsd)) : "Not counted"}</dd>
            </div>
            <div>
              <dt>Took</dt>
              <dd>{run.latencyMs === null ? "Not measured" : run.latencyMs < 1000 ? "Under a second" : `${Math.round(run.latencyMs / 1000)} s`}</dd>
            </div>
            <div>
              <dt>Looked at</dt>
              <dd>{opened === 0 ? "Only the question" : `${opened} ${opened === 1 ? "list" : "lists"} of yours`}</dd>
            </div>
          </dl>
          {canSave && (
            <div className="acts">
              <a className="btn btn-accent" href={`/api/ai/output/${run.id}/pdf`}>
                Save as PDF
              </a>
            </div>
          )}
        </div>
      </section>
      <div className={toolCalls.length > 0 ? "chat-page" : "case-stack"}>
        <WorkCard title="Answer">
          {answer || question ? (
            <ul className="talk">
              {question && (
                <li>
                  <small>
                    <b>Question</b>
                  </small>
                  <p>{question}</p>
                </li>
              )}
              {answer && (
                <li data-them="">
                  <small>
                    <b>{name}</b>
                  </small>
                  <p>{answer}</p>
                </li>
              )}
            </ul>
          ) : (
            <p className="case-none">No text was saved for this answer.</p>
          )}
          {state.tone === "danger" && !answer && <p className="case-none">The assistant did not manage it. Ask again a little later.</p>}
          <details className="chat-tech">
            <summary>For the person who looks after the system</summary>
            <ul>
              <li>Model: {run.model ?? "not saved"}</li>
              <li>
                Tokens: {run.totalTokens === null ? "not counted" : `${run.totalTokens.toLocaleString("en-US")} (question ${(run.promptTokens ?? 0).toLocaleString("en-US")}, answer ${(run.completionTokens ?? 0).toLocaleString("en-US")})`}
              </li>
              <li>Number: {run.id}</li>
              {run.errorMessage && <li>Error: {run.errorMessage}</li>}
              {canSave && (
                <li>
                  <a href={`/api/ai/output/${run.id}/json`}>Save as a data file</a>
                </li>
              )}
            </ul>
          </details>
        </WorkCard>
        {toolCalls.length > 0 && (
          <WorkCard title="Looked at" count={toolCalls.length}>
            <ul className="chat-asks">
              {toolCalls.map((c) => (
                <li key={c.id}>
                  <b>{LOOKED[c.toolName] ?? "Something else"}</b>
                  {c.status !== "success" && <StateDot tone={ended(c.status).tone}>{c.status === "blocked" ? "Not allowed, saw nothing" : "Did not open"}</StateDot>}
                  {c.inputJson != null && Object.keys(c.inputJson as object).length > 0 && (
                    <small>
                      <DataView value={c.inputJson} />
                    </small>
                  )}
                </li>
              ))}
            </ul>
          </WorkCard>
        )}
      </div>
    </div>
  );
}

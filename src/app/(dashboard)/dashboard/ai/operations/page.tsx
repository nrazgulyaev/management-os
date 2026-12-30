import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { AiHead } from "@/components/ai/ai-head";
import { NewBriefingButton } from "@/components/ai/ask-assistant";
import { RISK } from "@/components/ai/words";
import { getLatestOperationsSummary, listOperationsSummaries } from "@/features/ai/operations-copilot/service";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { isAiConfigured, isAiDryRun } from "@/lib/env";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Day briefing" };
export const dynamic = "force-dynamic";

type Point = { title: string; detail?: string; source?: string };
const risk = (level: string) => RISK[level] ?? RISK.normal;
/** Old briefings kept addresses of pages that have moved since. */
const pageOf = (source?: string) => (source === "/dashboard/operations/conflicts" ? "/dashboard/bookings/sync" : source?.startsWith("/dashboard/") ? source : null);

export default async function AIOperationsPage() {
  const [latest, history, ctx] = await Promise.all([getLatestOperationsSummary(), listOperationsSummaries({ limit: 30 }), getCurrentUserContext()]);
  const live = isAiConfigured() && !isAiDryRun();
  const canMake = hasPermission(ctx, "ai.run");
  const earlier = history.filter((h) => h.id !== latest?.id);

  return (
    <div className="work">
      <AiHead
        on="/dashboard/ai/operations"
        title="Day briefing"
        lead={live ? "The assistant reads tasks, bookings, stock and repairs and tells the day in a few lines." : "The AI is off, so the briefing is put together from today's figures without it."}
        actions={canMake ? <NewBriefingButton first={!latest} /> : undefined}
      />
      {!latest ? (
        <WorkEmpty photo="bali-coast" title="No briefing yet">
          Arrivals, tasks, double bookings and stock of the day, on one page. Nothing is changed by it.
        </WorkEmpty>
      ) : (
        <>
          <section className="work-card ai-brief big">
            <small>{stayMoment(latest.createdAt)}</small>
            <h2>{latest.title}</h2>
            <p>{latest.executiveSummary}</p>
            <footer>
              <StateDot tone={risk(latest.riskLevel).tone}>{risk(latest.riskLevel).label}</StateDot>
              {latest.runId && <Link href={`/dashboard/ai/runs/${latest.runId}`}>How it was made</Link>}
            </footer>
          </section>
          <div className="ai-points">
            <Points title="What to do" items={latest.recommendedActions} none="Nothing for today." main />
            <Points title="What may go wrong" items={latest.risks} none="Nothing stands out." />
            <Points title="Good to know" items={latest.highlights} none="Nothing special." />
          </div>
          {earlier.length > 0 && (
            <WorkCard title="Earlier" count={earlier.length}>
              <ul className="stays runs three">
                {earlier.map((s) => (
                  <li key={s.id}>
                    <div className="who">{s.runId ? <Link href={`/dashboard/ai/runs/${s.runId}`}>{s.title}</Link> : <b>{s.title}</b>}</div>
                    <p className="said one-line">{s.executiveSummary}</p>
                    <StateDot tone={risk(s.riskLevel).tone}>{risk(s.riskLevel).label}</StateDot>
                    <span className="at">{stayMoment(s.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}

function Points({ title, items, none, main }: { title: string; items: Point[]; none: string; main?: boolean }) {
  return (
    <section className="work-card" data-main={main || undefined}>
      <div className="head">
        <h2>{title}</h2>
      </div>
      {items.length === 0 ? (
        <p className="case-none">{none}</p>
      ) : (
        <ul>
          {items.map((it, i) => {
            const page = pageOf(it.source);
            return (
              <li key={i}>
                <b>{it.title}</b>
                {it.detail && <p>{it.detail}</p>}
                {page && <Link href={page}>Open the page</Link>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

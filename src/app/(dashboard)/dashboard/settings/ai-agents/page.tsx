/** Assistants of the company: which ones are on, whether they really work, and the way into each one's settings. */

import type { Metadata } from "next";
import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { EmptyState } from "@/components/ui/empty-state";
import { getDb } from "@/lib/db/client";
import { CONFIGURABLE_AGENTS, type AgentLiveStatus } from "@/features/ai-agents/agent-config-keys";
import { resolveAgentReadiness } from "@/features/ai-agents/agent-readiness";
import { ASSISTANT_GROUPS, ASSISTANT_WORDS } from "@/features/ai-agents/plain-names";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { ToggleAgentButton } from "./toggle-agent-button";

export const metadata: Metadata = { title: "AI assistants · Settings" };
export const dynamic = "force-dynamic";

const STATE: Record<AgentLiveStatus, { label: string; tone: Tone }> = {
  live: { label: "Works", tone: "ok" },
  dry_run: { label: "Practice only", tone: "warn" },
  no_key: { label: "No AI account", tone: "danger" },
  not_in_plan: { label: "Not in your plan", tone: "quiet" },
  off: { label: "Switched off", tone: "quiet" },
};

const head = (
  <WorkHead
    crumb={{ href: "/dashboard/settings", label: "Settings" }}
    title="AI assistants"
    lead="Switch an assistant off and it stops at once. Open one to change how free it is, how it writes and whose AI account pays."
  />
);

export default async function AiAgentSettingsPage() {
  let orgId: string | null = null;
  if (getDb()) orgId = await requireOrgId().catch(() => null);
  if (!orgId) {
    return (
      <div className="work">
        {head}
        <EmptyState title="Sign in to see the assistants" description="They are set up for each company separately." />
      </div>
    );
  }

  const ready = await resolveAgentReadiness(orgId, [...CONFIGURABLE_AGENTS]);
  const all = CONFIGURABLE_AGENTS.map((agentKey) => ({ ...ready.get(agentKey)!, ...ASSISTANT_WORDS[agentKey], agentKey }));
  const on = all.filter((r) => r.planAllows && r.enabled);
  const count = (s: AgentLiveStatus) => all.filter((r) => r.status === s).length;
  const own = all.filter((r) => r.hasOrgKey).length;
  const closed = count("not_in_plan");

  return (
    <div className="work">
      {head}
      <FigureStrip
        lead={{ label: "Switched on", value: `${on.length} of ${all.length}`, share: on.length / all.length, sub: closed > 0 ? `${closed} not in your plan` : "All are in your plan" }}
        rest={[
          { label: "Really work", value: count("live"), sub: "Have an AI account and answer", tone: count("live") > 0 ? "ok" : undefined },
          { label: "Practice only", value: count("dry_run"), sub: "Show sample text, spend nothing", tone: count("dry_run") > 0 ? "warn" : undefined },
          { label: "On your own AI account", value: own, sub: own > 0 ? "You pay the AI company directly" : "The rest use the shared account" },
        ]}
      />
      {ASSISTANT_GROUPS.map((g) => {
        const rows = all.filter((r) => r.group === g.key);
        return (
          <WorkCard key={g.key} title={g.title} count={rows.length} note={g.note}>
            <ul className="stays helpers">
              {rows.map((r) => (
                <li key={r.agentKey} data-past={r.planAllows && r.enabled ? undefined : true}>
                  <div className="who">
                    <Link href={`/dashboard/settings/ai-agents/${r.agentKey}`}>{r.name}</Link>
                    <small>{r.does}</small>
                  </div>
                  <span className="said">{r.lastRealRunAt ? `Last worked ${stayDay(baliDate(new Date(r.lastRealRunAt)))}` : "Has not worked yet"}</span>
                  <StateDot tone={STATE[r.status].tone}>{STATE[r.status].label}</StateDot>
                  {r.planAllows ? (
                    <ToggleAgentButton agentKey={r.agentKey} name={r.name} currentEnabled={r.enabled} />
                  ) : (
                    <Link href="/dashboard/billing/upgrade" className="flip-plan">
                      Change plan
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </WorkCard>
        );
      })}
      {/* Another subdomain in production, so plain links: a prefetch would fail there. */}
      <p className="set-side">
        Also part of the assistants: <a href="/development-os/settings/whatsapp">the WhatsApp number they write from</a> and{" "}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- cross-subdomain target */}
        <a href="/development-os/ai-agents/memory">what they remember</a>. Both open in Development OS.
      </p>
    </div>
  );
}

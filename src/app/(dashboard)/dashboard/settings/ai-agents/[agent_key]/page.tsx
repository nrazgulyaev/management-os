/** One assistant: on or off, how free it is, what it reads, whose AI account pays, and the instruction it gets. */

import type { Metadata } from "next";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { EmptyState } from "@/components/ui/empty-state";
import { getDb } from "@/lib/db/client";
import { orgAiAgentConfig } from "@/lib/db/schema/org-ai-agent-config";
import {
  AGENT_CATALOG,
  CONFIGURABLE_AGENTS,
  type AgentMode,
  type ConfigurableAgentKey,
  type KnowledgeSources,
} from "@/features/ai-agents/agent-config-keys";
import { ASSISTANT_WORDS } from "@/features/ai-agents/plain-names";
import { RUN_NOW_AGENTS } from "@/features/ai-agents/run-agent-config";
import { requireOrgId } from "@/features/auth/require-org";
import { getFeatureForOrg } from "@/lib/billing/gating";
import { ToggleAgentButton } from "../toggle-agent-button";
import { CustomPromptForm } from "./custom-prompt-form";
import { ProviderConfigForm } from "./provider-config-form";
import { AgentConfigForm } from "./agent-config-form";

export const metadata: Metadata = { title: "AI assistant · Settings" };
export const dynamic = "force-dynamic";

const THINKING: Record<1 | 2 | 3, string> = {
  1: "Quick and cheap: short tasks",
  2: "Balanced: everyday tasks",
  3: "Careful: harder questions, costs more",
};

const Head = ({ title, lead, actions }: { title: string; lead?: string; actions?: React.ReactNode }) => (
  <WorkHead crumb={{ href: "/dashboard/settings/ai-agents", label: "AI assistants" }} title={title} lead={lead} actions={actions} />
);

export default async function AiAgentDetailPage({ params }: { params: Promise<{ agent_key: string }> }) {
  const { agent_key: rawKey } = await params;
  if (!CONFIGURABLE_AGENTS.includes(rawKey as ConfigurableAgentKey)) {
    return (
      <div className="work">
        <Head title="No such assistant" />
        <EmptyState title="This assistant is not in the list" description="Go back to AI assistants and choose one there, or write to support." />
      </div>
    );
  }
  const agentKey = rawKey as ConfigurableAgentKey;
  const words = ASSISTANT_WORDS[agentKey];
  const { tier } = AGENT_CATALOG[agentKey];

  const db = getDb();
  const orgId = db ? await requireOrgId().catch(() => null) : null;
  if (!db || !orgId) {
    return (
      <div className="work">
        <Head title={words.name} />
        <EmptyState title="Sign in to set up this assistant" description="It is set up for each company separately." />
      </div>
    );
  }

  const [override] = await db
    .select()
    .from(orgAiAgentConfig)
    .where(and(eq(orgAiAgentConfig.organizationId, orgId), eq(orgAiAgentConfig.agentKey, agentKey)))
    .limit(1);

  const { enabled: planAllows } = await getFeatureForOrg(orgId, tier === 3 ? "ai.agents_full" : "ai.agents_basic");
  const isEnabled = planAllows && (!override || override.isEnabled);
  const rawMode = override?.agentMode;
  const mode: AgentMode = rawMode === "auto" || rawMode === "off" ? rawMode : "semi";
  const raw = override?.knowledgeSources as Partial<KnowledgeSources> | null | undefined;
  const sources: KnowledgeSources = {
    conversation: raw?.conversation !== false,
    project_memory: raw?.project_memory !== false,
    templates: raw?.templates !== false,
  };
  const run = agentKey in RUN_NOW_AGENTS ? RUN_NOW_AGENTS[agentKey as keyof typeof RUN_NOW_AGENTS] : null;
  const provider = override?.provider;

  return (
    <div className="work">
      <Head
        title={words.name}
        lead={`${words.does}.`}
        actions={
          planAllows ? (
            <ToggleAgentButton agentKey={agentKey} name={words.name} currentEnabled={isEnabled} />
          ) : (
            <Link href="/dashboard/billing/upgrade" className="btn btn-accent">
              Change plan to use it
            </Link>
          )
        }
      />
      <div className="case-cols">
        <main className="sheet-form">
          <AgentConfigForm agentKey={agentKey} currentMode={mode} currentTone={override?.tone ?? null} currentSources={sources} />
          <WorkCard title="Whose AI account pays" note="Your own key, or the shared account">
            <ProviderConfigForm
              agentKey={agentKey}
              currentProvider={provider === "anthropic" || provider === "openai" || provider === "gemini" ? provider : null}
              currentModel={override?.model ?? null}
              hasApiKey={Boolean(override?.apiKeyEncrypted)}
              apiKeySetAt={override?.apiKeySetAt?.toISOString() ?? null}
              lastTestStatus={override?.lastTestStatus === "ok" || override?.lastTestStatus === "failed" ? override.lastTestStatus : null}
              lastTestAt={override?.lastTestAt?.toISOString() ?? null}
              lastTestError={override?.lastTestError ?? null}
            />
          </WorkCard>
          {run && (
            <WorkCard title="What it is asked to do" note="Sent each time somebody starts it by hand">
              <CustomPromptForm agentKey={agentKey} currentOverride={override?.customPrompt ?? null} canonicalPrompt={run.kickoffPrompt} />
            </WorkCard>
          )}
        </main>
        <aside className="case-rail">
          <WorkCard title="Now">
            <dl className="case-facts">
              <div>
                <dt>State</dt>
                <dd>
                  <StateDot tone={isEnabled ? "ok" : "quiet"}>{!planAllows ? "Not in your plan" : isEnabled ? "Switched on" : "Switched off"}</StateDot>
                </dd>
              </div>
              <div>
                <dt>How it thinks</dt>
                <dd>{THINKING[tier]}</dd>
              </div>
              <div>
                <dt>AI account</dt>
                <dd>{override?.apiKeyEncrypted ? "Yours" : "Shared"}</dd>
              </div>
            </dl>
          </WorkCard>
          {(run || agentKey === "inbox" || agentKey === "memory") && (
            <WorkCard title="Its work">
              <p className="case-none">
                {run ? "Start it by hand and read what it wrote." : agentKey === "inbox" ? "Read the drafts and approve or reject them." : "See the facts it has saved."}
              </p>
              <div className="set-go">
                {/* Another subdomain in production, so a plain link: a prefetch would fail there. */}
                <a href={`/development-os/ai-agents/${run ? run.slug : agentKey}`} className="btn btn-secondary">
                  Open in Development OS
                </a>
              </div>
            </WorkCard>
          )}
        </aside>
      </div>
    </div>
  );
}

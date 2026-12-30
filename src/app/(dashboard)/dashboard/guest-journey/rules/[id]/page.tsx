import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { AutomationBuilderPage, AutomationDetail } from "@/components/guest-journey/automation-pages";
import { HOME } from "@/components/guest-journey/journey-parts";
import { OfferRuleButton, PauseRuleButton, RemoveRuleButton, ResumeRuleButton } from "@/components/guest-journey/rule-forms";
import { HOW, OFFERS, RULE_STATE, STAGES, WEIGHT, stateOf, whenSaid } from "@/components/guest-journey/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getGuestJourneyRule, listBuilderOptions } from "@/features/guest-journey/services";
import { publicSuggestionLabel, type SuggestionType } from "@/features/guest-journey/suggestions-pure";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Guest offer" };
export const dynamic = "force-dynamic";

export default async function JourneyRuleDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const rule = await getGuestJourneyRule(id);
  if (!rule) notFound();
  if (rule.actionType !== "suggestion") {
    const tools = await safeQuery("guest-journey.tools", getWorkTools(rule.organizationId), NO_TOOLS);
    if (!tools.automations) redirect(`${HOME}/rules`);
    if ((await searchParams).edit && rule.status !== "archived") return <AutomationBuilderPage organizationId={rule.organizationId} rule={rule} />;
    return <AutomationDetail rule={rule} />;
  }
  const [ctx, options] = await Promise.all([getCurrentUserContext(), listBuilderOptions(rule.organizationId)]);
  const state = stateOf(RULE_STATE, rule.status);
  const live = rule.status !== "archived";
  const canWrite = live && hasPermission(ctx, "guest_journey.write");
  const seen = rule.suggestionType ? publicSuggestionLabel(rule.suggestionType as SuggestionType) : null;
  const villa = options.villas.find((v) => v.id === rule.villaId)?.name;
  const from = options.channels.find((c) => c.key === rule.appliesToChannel)?.name ?? rule.appliesToChannel;

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href={HOME}>Guest journey</Link>
        <Link href={`${HOME}/rules`}>Rules</Link>
        <span>{rule.name}</span>
      </nav>
      <section className="case">
        <div className="body">
          <div className="top">
            <div>
              <h1>{rule.name}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
              </p>
            </div>
            <div className="sum">
              <b>{whenSaid(rule.triggerAnchor, rule.offsetMinutes)}</b>
              <span>{STAGES[rule.journeyStage] ?? rule.journeyStage}</span>
            </div>
          </div>
          <dl className="case-facts">
            <div>
              <dt>What we offer</dt>
              <dd>{rule.suggestionType ? (OFFERS[rule.suggestionType] ?? rule.suggestionType) : "Nothing on the page"}</dd>
            </div>
            <div>
              <dt>How the guest learns</dt>
              <dd>{rule.templateKey ? (HOW[rule.channel] ?? HOW.in_app) : HOW.none}</dd>
            </div>
            <div>
              <dt>For whom</dt>
              <dd>{[villa ?? "All villas", from ? `guests from ${from}` : "all guests"].join(", ")}</dd>
            </div>
            <div>
              <dt>Among other offers</dt>
              <dd>{WEIGHT[rule.priority] ?? rule.priority}</dd>
            </div>
          </dl>
          {live && (
            <div className="acts">
              {rule.status === "paused" && canWrite && <ResumeRuleButton id={rule.id} />}
              {canWrite && (
                <OfferRuleButton
                  className={rule.status === "paused" ? "btn" : "btn btn-primary"}
                  channels={options.channels}
                  rule={{
                    id: rule.id,
                    name: rule.name,
                    description: rule.description,
                    journeyStage: rule.journeyStage,
                    triggerAnchor: rule.triggerAnchor,
                    offsetMinutes: rule.offsetMinutes,
                    channel: rule.channel,
                    suggestionType: rule.suggestionType,
                    priority: rule.priority,
                    templateKey: rule.templateKey,
                    appliesToChannel: rule.appliesToChannel,
                  }}
                />
              )}
              {rule.status === "active" && canWrite && <PauseRuleButton id={rule.id} />}
              {hasPermission(ctx, "guest_journey.manage") && <RemoveRuleButton id={rule.id} />}
            </div>
          )}
        </div>
      </section>
      <div className={seen && rule.description ? "work-pair" : undefined}>
        {seen && (
          <WorkCard title="What the guest reads">
            <blockquote className="wish">
              <b>{seen.title}</b>
              {seen.body && <p>{seen.body}</p>}
              <span className="btn btn-sm" aria-hidden>
                {seen.ctaLabel}
              </span>
            </blockquote>
          </WorkCard>
        )}
        {rule.description && (
          <WorkCard title="Note for the team">
            <p className="case-none">{rule.description}</p>
          </WorkCard>
        )}
      </div>
    </div>
  );
}

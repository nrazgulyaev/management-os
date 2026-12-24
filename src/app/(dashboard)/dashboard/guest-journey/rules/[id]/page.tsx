import { humanize } from "@/lib/display";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AutomationBuilderPage, AutomationDetail } from "@/components/guest-journey/automation-pages";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { Badge } from "@/components/ui/badge";
import { getGuestJourneyRule } from "@/features/guest-journey/services";
import {
  ArchiveRuleButton,
  PauseRuleButton,
  ResumeRuleButton,
} from "@/components/guest-journey/journey-buttons";
import { EditGuestJourneyRuleForm } from "@/components/guest-journey/edit-rule-form";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Journey rule" };
export const dynamic = "force-dynamic";

export default async function JourneyRuleDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const rule = await getGuestJourneyRule(id);
  if (!rule) notFound();
  if (rule.actionType !== "suggestion") {
    const tools = await safeQuery("guest-journey.tools", getWorkTools(rule.organizationId), NO_TOOLS);
    if (!tools.automations) redirect("/dashboard/guest-journey/rules");
    if ((await searchParams).edit && rule.status !== "archived") return <AutomationBuilderPage organizationId={rule.organizationId} rule={rule} />;
    return <AutomationDetail rule={rule} />;
  }
  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/guest-journey">Guest journey</Link> /{" "}
            <Link href="/dashboard/guest-journey/rules">Rules</Link> /{" "}
            <span>{rule.name}</span>
          </div>
          <h1>{rule.name}</h1>
          {rule.description && (
            <p className="text-[13px] text-ink-3 mt-2 max-w-[760px]">
              {rule.description}
            </p>
          )}
        </div>
        <div className="actions">
          {rule.status === "active" ? (
            <PauseRuleButton id={rule.id} />
          ) : rule.status === "paused" ? (
            <ResumeRuleButton id={rule.id} />
          ) : null}
          {rule.status !== "archived" && <ArchiveRuleButton id={rule.id} />}
        </div>
      </div>

      {rule.status !== "archived" && (
        <div className="mb-6">
          <EditGuestJourneyRuleForm
            rule={{
              id: rule.id,
              name: rule.name,
              description: rule.description ?? null,
              journeyStage: rule.journeyStage,
              triggerAnchor: rule.triggerAnchor,
              offsetMinutes: rule.offsetMinutes,
              channel: rule.channel,
              suggestionType: rule.suggestionType ?? null,
              priority: rule.priority,
              templateKey: rule.templateKey ?? null,
              appliesToChannel: rule.appliesToChannel ?? null,
            }}
          />
        </div>
      )}

      <h2 className="display text-[22px] font-normal mb-3.5">
        Trigger + dispatch
      </h2>
      <dl className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
        <Field label="Rule key" value={rule.ruleKey} mono />
        <Field label="Stage" value={rule.journeyStage.replace("_", " ")} />
        <Field label="Anchor" value={rule.triggerAnchor.replace("_", " ")} />
        <Field
          label="Offset"
          value={`${rule.offsetMinutes >= 0 ? "+" : ""}${rule.offsetMinutes}m`}
          mono
        />
        <Field label="Channel" value={humanize(rule.channel)} />
        <Field label="Priority" value={humanize(rule.priority)} />
        <Field label="Suggestion" value={humanize(rule.suggestionType) ?? "—"} />
        <Field label="Template key" value={rule.templateKey ?? "—"} mono />
        <Field
          label="Channel filter"
          value={humanize(rule.appliesToChannel) ?? "any"}
        />
        <Field
          label="Status"
          valueNode={
            <Badge
              tone={
                rule.status === "active"
                  ? "success"
                  : rule.status === "paused"
                    ? "warning"
                    : "neutral"
              }
            >
              {humanize(rule.status)}
            </Badge>
          }
        />
      </dl>
    </>
  );
}

function Field({
  label,
  value,
  valueNode,
  mono,
}: {
  label: string;
  value?: string;
  valueNode?: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="card px-4 py-3.5">
      <dt className="mono text-[10px] uppercase tracking-[0.16em] text-ink-4">
        {label}
      </dt>
      <dd className={`mt-1 ${mono ? "mono text-xs" : "text-sm"}`}>
        {valueNode ?? value ?? "—"}
      </dd>
    </div>
  );
}

import { ToolSwitch } from "@/components/calendar/tool-switch";
import { FigureStrip, WorkEmpty } from "@/components/dashboard/work-page";
import { AutomationList } from "@/components/guest-journey/automation-pages";
import { JourneyHead } from "@/components/guest-journey/journey-parts";
import { OfferRules } from "@/components/guest-journey/offer-rules";
import { OfferRuleButton } from "@/components/guest-journey/rule-forms";
import { STAGES } from "@/components/guest-journey/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listBuilderOptions, listGuestJourneyRules } from "@/features/guest-journey/services";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "Guest offers" };
export const dynamic = "force-dynamic";

export default async function JourneyRulesList() {
  const organizationId = await requireOrgId();
  const [tools, ctx] = await Promise.all([safeQuery("guest-journey.tools", getWorkTools(organizationId), NO_TOOLS), getCurrentUserContext()]);
  if (tools.automations) return <AutomationList />;
  const [all, options] = await Promise.all([listGuestJourneyRules(), listBuilderOptions(organizationId)]);
  const rules = all.filter((r) => r.actionType === "suggestion");
  const works = rules.filter((r) => r.status === "active");
  const paused = rules.filter((r) => r.status === "paused").length;
  const covered = new Set(works.map((r) => r.journeyStage)).size;
  const add = hasPermission(ctx, "guest_journey.write") ? (
    <OfferRuleButton villas={options.villas.map((v) => ({ id: v.id, label: v.name }))} channels={options.channels} />
  ) : null;
  const tryOut = hasPermission(ctx, "channels.write") && <ToolSwitch tool="automations" on label="Try automations" />;
  return (
    <div className="work">
      <JourneyHead
        on="/rules"
        title="Rules"
        lead="What we offer a guest, and at which moment of the stay."
        actions={
          <>
            {tryOut}
            {rules.length > 0 && add}
          </>
        }
      />
      {rules.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No offers yet" actions={add}>
          Add an airport pickup a day before arrival. The guest sees it on the stay page and orders if they wish.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "At work", value: `${works.length} of ${works.length + paused}`, share: works.length + paused ? works.length / (works.length + paused) : 0, sub: paused > 0 ? `${paused} on pause` : "none on pause" }}
            rest={Object.entries({ [STAGES.pre_arrival!]: ["pre_arrival", "arrival_day"], [STAGES.in_stay!]: ["in_stay", "pre_checkout"], [STAGES.post_stay!]: ["checkout_day", "post_stay"] }).map(([label, stages]) => {
              const n = works.filter((r) => stages.includes(r.journeyStage)).length;
              return { label, value: n, sub: n > 0 ? `${n === 1 ? "offer" : "offers"} at work` : covered > 0 ? "guests hear nothing" : "nothing yet" };
            })}
          />
          <OfferRules rules={rules} />
        </>
      )}
    </div>
  );
}

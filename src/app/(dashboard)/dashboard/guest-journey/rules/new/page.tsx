import Link from "next/link";
import { CreateGuestJourneyRuleForm } from "@/components/guest-journey/create-rule-form";
import { AutomationBuilderPage } from "@/components/guest-journey/automation-pages";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "New journey rule" };
export const dynamic = "force-dynamic";

export default async function NewJourneyRulePage() {
  const organizationId = await requireOrgId();
  const tools = await safeQuery("guest-journey.tools", getWorkTools(organizationId), NO_TOOLS);
  if (tools.automations) return <AutomationBuilderPage organizationId={organizationId} />;
  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/guest-journey">Guest journey</Link> /{" "}
            <Link href="/dashboard/guest-journey/rules">Rules</Link> /{" "}
            <span>New</span>
          </div>
          <h1>New journey rule</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[760px]">
            Choose stage + anchor + offset. The runner will materialise one
            (booking, rule) row per active booking and dispatch when
            scheduled_for arrives.
          </p>
        </div>
      </div>

      <h2 className="display text-[22px] font-normal mb-3.5">
        Rule definition
      </h2>
      <div className="card px-5 py-[18px]">
        <CreateGuestJourneyRuleForm />
      </div>
    </>
  );
}

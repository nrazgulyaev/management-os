import { redirect } from "next/navigation";
import { AutomationBuilderPage } from "@/components/guest-journey/automation-pages";
import { HOME } from "@/components/guest-journey/journey-parts";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "New automation" };
export const dynamic = "force-dynamic";

/** Offers are added in a window on the list. Only automations have a page of their own. */
export default async function NewJourneyRulePage() {
  const organizationId = await requireOrgId();
  const tools = await safeQuery("guest-journey.tools", getWorkTools(organizationId), NO_TOOLS);
  if (!tools.automations) redirect(`${HOME}/rules`);
  return <AutomationBuilderPage organizationId={organizationId} />;
}

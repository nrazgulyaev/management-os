import { AiDraftsView } from "@/components/ai-drafts/ai-drafts-view";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";

export const metadata = { title: "AI drafts" };
export const dynamic = "force-dynamic";

/** Review queue for drafts proposed by AI assistants. Nothing here is applied or sent until a person approves it. */
export default async function AiDraftsPage() {
  await requireInternalUser();
  const organizationId = await requireOrgId();
  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">AI / <span>Drafts</span></div>
          <h1>AI drafts</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            Changes proposed by an AI assistant connected to Arconique OS. They are drafts only: approve to create the record, or reject. Replies are text only and are never sent from here.
          </p>
        </div>
      </div>
      <AiDraftsView organizationId={organizationId} kinds={["maintenance_ticket", "thread_reply"]} />
    </>
  );
}

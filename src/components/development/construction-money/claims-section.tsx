import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { getCommitmentClaimsView } from "@/lib/development/server/construction-money/claims-queries";
import { ClaimsPanel } from "./claims-panel";

/**
 * Server wrapper: loads the claims view (org-scoped) for one ledger
 * commitment and hands plain strings to the client panel.
 */
export async function ClaimsSection({ commitmentId }: { commitmentId: string }) {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const view = await getCommitmentClaimsView(db, organizationId, commitmentId);
  if (!view) return null;
  return <ClaimsPanel view={view} />;
}

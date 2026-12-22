import "server-only";

import { requireDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { listIdentityDocs } from "@/lib/identity-docs/core";
import { getIdentityStorage } from "@/lib/identity-docs/storage";
import { guestIdReadiness, isoDay, type IdentitySubjectType } from "@/lib/identity-docs/rules";
import { IdentityDocsPanel } from "./identity-docs-panel";

/**
 * Server wrapper: loads the (org-scoped) identity documents of ONE subject and
 * renders the staff panel. `canReview` must be computed by the page from the
 * viewer's permissions; the actions re-check on the server regardless.
 */
export async function IdentityDocsSection({
  subjectType,
  subjectId,
  canReview,
  adults,
}: {
  subjectType: IdentitySubjectType;
  subjectId: string;
  canReview: boolean;
  /** guest only: adults on the booking, for the readiness line. */
  adults?: number | null;
}) {
  const organizationId = await requireOrgId();
  const docs = await listIdentityDocs(requireDb(), organizationId, subjectType, subjectId);
  const readiness =
    subjectType === "guest"
      ? guestIdReadiness(
          adults,
          docs.map((d) => ({ slot: d.slot, status: d.status, expiryDate: d.expiryDate })),
          isoDay(new Date()),
        )
      : null;
  const slotLabel = (slot: number) =>
    subjectType === "guest" ? `Adult ${slot + 1}` : slot === 1 ? "Company deed" : "ID";
  return (
    <div className="space-y-2">
      {readiness ? <p className="text-xs text-ink-2">{readiness.label}</p> : null}
      <IdentityDocsPanel
        subjectType={subjectType}
        slotLabel={slotLabel}
        storageReady={getIdentityStorage().configured}
        canReview={canReview}
        docs={docs.map((d) => ({
          id: d.id,
          slot: d.slot,
          docType: d.docType,
          country: d.country,
          expiryDate: d.expiryDate,
          numberMasked: d.numberMasked,
          fileName: d.fileName,
          effectiveStatus: d.effectiveStatus,
          reviewReason: d.reviewReason,
          submittedAt: d.submittedAt ? d.submittedAt.toISOString() : null,
        }))}
      />
    </div>
  );
}

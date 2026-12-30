import * as React from "react";
import Link from "next/link";
import { WorkEmpty, WorkHead } from "@/components/dashboard/work-page";

/**
 * Block 08 — the canonical "Forbidden" render for a gated cabinet route.
 *
 * Every gated page denies access the SAME way: never a crash, never a silent
 * leak. Pages call:
 *
 *   const { allowed } = await requireCabinetAccess("finance");
 *   if (!allowed) return <CabinetGate cabinet="Finance" />;
 *
 * The matrix the admin edits in /dashboard/settings/roles/matrix drives
 * whether `allowed` is true, so this panel is the visible end of the
 * "who-sees-what" loop.
 */
export function CabinetGate({
  cabinet,
  reason,
}: {
  /** Human label, e.g. "Finance" — used in the heading + breadcrumb. */
  cabinet: string;
  /** Optional override copy for the restriction body. */
  reason?: React.ReactNode;
}) {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard", label: "Home" }} title={cabinet} />
      <WorkEmpty
        photo="villa-hillside"
        title="This page is closed for your role"
        actions={
          <>
            <Link href="/dashboard" className="btn btn-primary">
              Go home
            </Link>
            <Link href="/dashboard/settings/roles/matrix" className="btn btn-ghost">
              Who sees what
            </Link>
          </>
        }
      >
        {reason ?? "The person who manages your team can open it for you."}
      </WorkEmpty>
    </div>
  );
}

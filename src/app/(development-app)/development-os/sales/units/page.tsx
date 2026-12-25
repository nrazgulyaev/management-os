import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Card } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { UnitBoardClient } from "@/components/development/sales/unit-board-client";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import {
  getUnitBoard,
  listBoardProjects,
  listOffers,
  listSchemesForOrg,
} from "@/lib/development/server/sales/unit-board";

/**
 * Unit availability board (Dev OS sales). Every unit of the org's projects
 * with its live sale status (contract > reservation > release/hold),
 * price, bulk release/hold controls and shareable offer links.
 */
export const metadata: Metadata = { title: "Unit board · Development OS" };
export const dynamic = "force-dynamic";

export default async function UnitBoardPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const sp = await searchParams;
  const orgId = await requireOrgId();
  const projects = await safeQuery("unit-board.projects", listBoardProjects(orgId), []);
  const projectId = projects.some((p) => p.id === sp.project) ? sp.project! : null;
  const [units, schemes, offers] = await Promise.all([
    safeQuery("unit-board.units", getUnitBoard(orgId, projectId), []),
    safeQuery("unit-board.schemes", listSchemesForOrg(orgId), []),
    safeQuery("unit-board.offers", listOffers(orgId), []),
  ]);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const offerBaseUrl = `${proto}://${host}`;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/sales">Sales</Link> /{" "}
            <span>Unit board</span>
          </div>
          <h1>Unit board</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            Every unit and whether it can be sold right now. Reservations and contracts set the status
            automatically; use release and hold for everything else. Share a unit with a buyer as an
            offer link with a locked price and payment plans.
          </p>
        </div>
        <div className="right">
          <Link href="/development-os/sales/units/consistency" className="text-[12px] underline text-ink-3">
            Consistency report
          </Link>
        </div>
      </div>

      {projects.length > 1 ? (
        <div className="flex flex-wrap gap-2 mb-5">
          <Link
            href="/development-os/sales/units"
            className={`text-[12px] px-2.5 py-1 rounded-full border ${projectId ? "border-line-soft text-ink-3" : "border-accent text-ink"}`}
          >
            All projects
          </Link>
          {projects.map((p) => (
            <Link
              key={p.id}
              href={`/development-os/sales/units?project=${p.id}`}
              className={`text-[12px] px-2.5 py-1 rounded-full border ${projectId === p.id ? "border-accent text-ink" : "border-line-soft text-ink-3"}`}
            >
              {p.name} · {p.units}
            </Link>
          ))}
        </div>
      ) : null}

      {units.length === 0 ? (
        <Card padding="default">
          <EmptyState title="No units yet" description="Add units to a project first — they appear here automatically." />
        </Card>
      ) : (
        <UnitBoardClient units={units} schemes={schemes} offers={offers} offerBaseUrl={offerBaseUrl} />
      )}
    </DevelopmentShell>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { NewUpdateForm } from "@/components/development/investor-updates/updates-client";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { listProjectsForUpdates, listUpdates } from "@/lib/development/server/investor-updates/updates";
import { STATUS_LABEL, lastCompletedQuarter, type UpdateStatus } from "@/lib/development/investor-updates/update-pure";
import { formatDate } from "@/lib/utils";

/** Quarterly investor updates: draft from real project data, approve, then send. */
export const metadata: Metadata = { title: "Investor updates · Development OS" };
export const dynamic = "force-dynamic";

const TONE: Record<UpdateStatus, "soft" | "info" | "gold" | "ok"> = { draft: "soft", edited: "info", approved: "gold", sent: "ok" };

export default async function InvestorUpdatesPage() {
  const orgId = await requireOrgId();
  const [updates, projects] = await Promise.all([
    safeQuery("investor-updates.list", listUpdates(orgId), []),
    safeQuery("investor-updates.projects", listProjectsForUpdates(orgId), []),
  ]);
  const q = lastCompletedQuarter(new Date());

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <span>Investor updates</span>
          </div>
          <h1>Investor updates</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            One update per project and quarter. The draft is built from the construction, budget, sales and capital data already in the app,
            in English, Russian and Indonesian. Nothing reaches investors until a team member approves it and presses send.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-6">
        <NewUpdateForm projects={projects} defaultYear={q.year} defaultQuarter={q.quarter} />
        <section className="card p-0 overflow-x-auto">
          {updates.length === 0 ? (
            <div className="p-6 text-[13px] text-ink-3">No updates yet. Pick a project and quarter above to build the first draft.</div>
          ) : (
            <table className="data w-full text-[13px]">
              <thead>
                <tr>
                  <th className="text-left">Project</th>
                  <th className="text-left">Quarter</th>
                  <th className="text-left">Status</th>
                  <th className="text-left">Draft type</th>
                  <th className="text-left">Approved by</th>
                  <th className="text-left">Sent</th>
                  <th className="text-right">Opened</th>
                </tr>
              </thead>
              <tbody>
                {updates.map((u) => (
                  <tr key={u.id}>
                    <td className="row-title"><Link href={`/development-os/investor-updates/${u.id}`}>{u.projectName}</Link></td>
                    <td>Q{u.quarter} {u.year}</td>
                    <td><HandoffBadge tone={TONE[u.status]}>{STATUS_LABEL[u.status]}</HandoffBadge></td>
                    <td className="text-ink-3">{u.draftMode === "ai_polish" ? "AI-polished" : "Template draft"}</td>
                    <td className="text-ink-3">{u.approvedAt ? `${u.approvedByName ?? "Team member"}, ${formatDate(u.approvedAt, "short")}` : "—"}</td>
                    <td className="text-ink-3">{u.sentAt ? `${formatDate(u.sentAt, "short")}${u.sentByName ? ` by ${u.sentByName}` : ""}` : "—"}</td>
                    <td className="num">{u.status === "sent" ? `${u.opened}/${u.recipients}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </DevelopmentShell>
  );
}

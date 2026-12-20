import type { Metadata } from "next";
import Link from "next/link";
import { DevelopmentShell } from "@/components/development/development-shell";
import { DigestToggle } from "@/components/development/sales/digest-toggle";
import { getSalesDigestOptIn } from "@/lib/development/server/sales/digest";
import { MyDayList } from "@/components/development/sales/my-day-list";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { getMyDay, type MyDay } from "@/lib/development/server/sales/my-day";
import { countByKind, MY_DAY_KINDS, MY_DAY_KIND_LABEL } from "@/lib/development/sales/my-day-pure";

/**
 * My day (Dev OS sales): everything that needs the logged-in salesperson
 * today, ranked by urgency — new leads waiting, buyer replies, tasks,
 * opened offers, deal deadlines and unit holds. Managers can switch to the
 * whole team.
 */
export const metadata: Metadata = { title: "My day · Development OS" };
export const dynamic = "force-dynamic";

const TEAM_ROLES = ["sales_manager", "director"];

export default async function MyDayPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCurrentUserContext();
  const orgId = await requireOrgId();
  const canTeam = !!(ctx.isOrgAdmin || ctx.isSuperAdmin || ctx.roles.some((r) => TEAM_ROLES.includes(r)));
  const team = canTeam && sp.scope === "team";
  const userId = ctx.appUser?.id ?? null;
  const noUser = !team && !userId;

  const fallback: MyDay = {
    scope: team ? "team" : "mine", generatedAt: new Date().toISOString(), slaTargetMinutes: 30,
    items: [], counts: countByKind([]), failed: [...MY_DAY_KINDS],
  };
  const day = noUser
    ? { ...fallback, failed: [] }
    : await safeQuery("my-day", getMyDay(orgId, team ? null : userId), fallback, 12_000);

  const digestOn = userId ? await safeQuery("my-day-digest", getSalesDigestOptIn(orgId, userId), false) : false;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/sales">Sales</Link> / <span>My day</span>
          </div>
          <h1>{team ? "Team day" : "My day"}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            {team
              ? "Everything open across the sales team, most urgent first."
              : "What needs you today, most urgent first. New leads nobody owns yet are included so none are missed."}
          </p>
        </div>
        {canTeam && (
          <div className="actions">
            <Link href="/development-os/sales/my-day" className={`btn btn-sm ${team ? "btn-secondary" : ""}`}>Mine</Link>
            <Link href="/development-os/sales/my-day?scope=team" className={`btn btn-sm ${team ? "" : "btn-secondary"}`}>Whole team</Link>
          </div>
        )}
      </div>

      {userId && <DigestToggle initial={digestOn} />}
      {noUser && <div className="card px-4 py-3 text-[13px] text-ink-2 mb-4">Your account is not linked to a user profile, so there is nothing personal to show.</div>}
      {day.failed.length > 0 && (
        <div className="rounded-sm border border-danger/30 bg-danger-weak/40 px-3 py-2 text-xs text-ink mb-4">
          Could not load: {day.failed.map((k) => MY_DAY_KIND_LABEL[k].toLowerCase()).join(", ")}. The counts below may be incomplete.
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3 mb-6">
        {MY_DAY_KINDS.map((k) => (
          <div key={k} className="card px-4 py-3">
            <div className="label">{MY_DAY_KIND_LABEL[k]}</div>
            <div className="font-mono text-[20px] text-ink mt-1">{day.failed.includes(k) ? "—" : day.counts[k]}</div>
          </div>
        ))}
      </div>

      <MyDayList items={day.items} />
    </DevelopmentShell>
  );
}

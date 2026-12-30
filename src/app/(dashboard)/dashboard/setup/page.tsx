import type { Metadata } from "next";
import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { SetupFinishButton } from "@/components/setup-finish-button";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getOnboardingProgress, getSetupCounts } from "@/features/keystone/services";

export const metadata: Metadata = { title: "First steps" };
export const dynamic = "force-dynamic";

/** What a new company does first. Only for admins: the same right as inviting people. */
export default async function SetupPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "users.write")) {
    return <Forbidden title="Only for admins" reason="An admin of your company does the first steps." homeHref="/dashboard" homeLabel="Home" />;
  }
  const orgId = ctx.appUser?.organizationId;
  const [counts, progress] = await Promise.all([getSetupCounts(), orgId ? getOnboardingProgress(orgId) : null]);
  const steps = [
    { title: "Projects", about: "A project is a group of villas in one place. Every villa belongs to one, so it comes first.", have: counts.projects, need: 1, one: "project", href: "/dashboard/projects/new", all: "/dashboard/projects", act: "Add a project" },
    { title: "Villas", about: "Each villa has its own calendar, prices and owners.", have: counts.villas, need: 1, one: "villa", href: "/dashboard/villas/new", all: "/dashboard/villas", act: "Add a villa" },
    { title: "Team", about: "Managers, reception, cleaners, security. Each person sees only what their role allows.", have: counts.teamMembers, need: 2, one: "person", many: "people", href: "/dashboard/settings/team", all: "/dashboard/settings/team", act: "Invite a person" },
    { title: "What each role sees", about: "It works as it is. Change it only if your team works in another way.", have: counts.roleOverrides, need: 1, one: "change", href: "/dashboard/settings/roles/matrix", all: "/dashboard/settings/roles/matrix", act: "Look at the roles", free: true },
  ];
  const must = steps.filter((s) => !s.free);
  const done = must.filter((s) => s.have >= s.need).length;
  const next = must.find((s) => s.have < s.need);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard", label: "Home" }} title="First steps" lead="Three things, and you can take bookings. Come back to this page whenever you like." actions={!progress?.dismissed && <SetupFinishButton done={!next} />} />
      <FigureStrip
        lead={{ label: "Done", value: `${done} of ${must.length}`, share: done / must.length, sub: next ? `Next: ${next.title.toLowerCase()}` : "You can start" }}
        rest={[
          { label: "Projects", value: counts.projects },
          { label: "Villas", value: counts.villas },
          { label: "People in the team", value: counts.teamMembers },
        ]}
      />
      <WorkCard title="Steps">
        <ul className="stays launch first-steps">
          {steps.map((s) => {
            const ready = s.have >= s.need;
            return (
              <li key={s.title}>
                <div className="who">
                  {ready ? <Link href={s.all}>{s.title}</Link> : <b>{s.title}</b>}
                </div>
                <div className="said">{s.about}</div>
                <StateDot tone={ready || s.free ? "ok" : s === next ? "warn" : "quiet"}>{ready ? `${s.have} ${s.have === 1 ? s.one : (s.many ?? `${s.one}s`)}` : s.free ? "As usual" : s === next ? "Do it now" : "After that"}</StateDot>
                <div className="acts">
                  <Link href={s.href} className={s === next ? "btn btn-sm btn-primary" : "btn btn-sm btn-ghost"}>
                    {s.act}
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      </WorkCard>
    </div>
  );
}

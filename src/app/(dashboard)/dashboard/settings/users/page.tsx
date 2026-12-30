import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listAppUsers } from "@/features/auth/users-service";
import { roleName } from "@/features/team/role-name";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { initials } from "@/lib/initials";

export const metadata = { title: "Logins" };
export const dynamic = "force-dynamic";

/** Every login of the company, whoever it belongs to, and whether it can really sign in. */
export default async function UsersPage() {
  const users = await listAppUsers();
  const canSignIn = users.filter((u) => u.status === "active" && u.authLinked);
  const waiting = users.filter((u) => u.status === "active" && !u.authLinked);
  const closed = users.length - canSignIn.length - waiting.length;
  const noRole = users.filter((u) => u.status === "active" && u.roles.length === 0).length;

  const state = (u: (typeof users)[number]): { tone: Tone; label: string } =>
    u.status !== "active" ? { tone: "quiet", label: "Closed" } : u.authLinked ? { tone: "ok", label: "Can sign in" } : { tone: "warn", label: "No password yet" };
  const list = [...canSignIn, ...waiting, ...users.filter((u) => u.status !== "active")];

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/settings", label: "Settings" }}
        title="Logins"
        lead="Staff, owners and partners. Open a login to give it an owner's cabinet."
        actions={
          <Link href="/dashboard/settings/team" className="btn btn-accent">
            Add a person
          </Link>
        }
      />
      <DbStatusNotice />
      <FigureStrip
        lead={{ label: "Can sign in", value: `${canSignIn.length} of ${users.length}`, share: users.length ? canSignIn.length / users.length : 0 }}
        rest={[
          { label: "No password yet", value: waiting.length, sub: waiting.length > 0 ? "Invited, but have not set one" : "Everyone has one", tone: waiting.length > 0 ? "warn" : undefined },
          { label: "Without a role", value: noRole, sub: noRole > 0 ? "They sign in and see almost nothing" : "Everyone has a role", tone: noRole > 0 ? "warn" : undefined },
          { label: "Closed", value: closed, sub: "Can no longer sign in" },
        ]}
      />
      <WorkCard title="Everyone" count={users.length}>
        {users.length === 0 ? (
          <p className="case-none">No logins yet. Add the first person on the Team page.</p>
        ) : (
          <ul className="stays team">
            {list.map((u) => {
              const s = state(u);
              return (
                <li key={u.id} data-past={u.status === "active" ? undefined : true}>
                  <span className="face" aria-hidden>
                    {initials(u.fullName)}
                  </span>
                  <div className="who">
                    <Link href={`/dashboard/settings/users/${u.id}`}>{u.fullName}</Link>
                    <small>{u.email}</small>
                  </div>
                  <div className="when">
                    <b>{u.roles.length > 0 ? u.roles.map((r) => roleName(r)).join(", ") : "No role"}</b>
                    <small>since {stayDay(baliDate(new Date(u.createdAt)))}</small>
                  </div>
                  <StateDot tone={s.tone}>{s.label}</StateDot>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

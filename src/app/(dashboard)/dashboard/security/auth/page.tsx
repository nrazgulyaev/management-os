import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { RevokeMfaFactorButton } from "@/components/security/mfa-buttons";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { listAppUsers } from "@/features/auth/users-service";
import { requireCabinetAccess } from "@/features/keystone/access";
import { listActiveLoginLocks, listRecentLoginAttempts, summariseRecentLoginAttempts } from "@/features/security-baseline/login-throttle";
import { listMfaFactorsForAdmin } from "@/features/security-baseline/mfa-services";
import { roleName } from "@/features/team/role-name";
import { stayMoment } from "@/lib/stay-dates";
import { SecurityHead, initials } from "../_parts";

export const metadata = { title: "Who signs in" };
export const dynamic = "force-dynamic";

export default async function WhoSignsInPage() {
  const { allowed } = await requireCabinetAccess("security");
  if (!allowed) return <CabinetGate cabinet="Security" />;
  const [team, factors, attempts, locks, day, me] = await Promise.all([
    listAppUsers(),
    listMfaFactorsForAdmin(),
    listRecentLoginAttempts(1000),
    listActiveLoginLocks(),
    summariseRecentLoginAttempts(),
    getCurrentUserContext(),
  ]);
  const people = team
    .filter((u) => u.status === "active")
    .map((u) => ({
      ...u,
      // The newest one comes first.
      factor: factors.find((f) => f.appUserId === u.id && f.status === "verified") ?? factors.find((f) => f.appUserId === u.id && f.status === "pending"),
      last: attempts.find((a) => a.succeeded && a.emailNormalized === u.email.toLowerCase()),
    }));
  const safe = people.filter((p) => p.factor?.status === "verified").length;
  const closed = locks.filter((l, i) => locks.findIndex((o) => o.emailNormalized === l.emailNormalized) === i);
  const nameOf = (email: string | null) => people.find((p) => p.email.toLowerCase() === email)?.fullName ?? email ?? "Somebody";

  return (
    <div className="work">
      <SecurityHead on="/auth" title="Who signs in" lead="The second step is a code from the phone. With it, a stolen password alone does not open the account." />
      <FigureStrip
        lead={{ label: "Protected by a second step", value: `${safe} of ${people.length}`, share: people.length > 0 ? safe / people.length : 0, sub: safe === people.length ? "Everybody is protected" : "Ask the others to switch it on" }}
        rest={[
          { label: "Signed in", value: day.successfulLast24h, sub: "in the last 24 hours" },
          { label: "Wrong password", value: day.failedLast24h, sub: "in the last 24 hours" },
          { label: "Locked out now", value: closed.length, sub: "after many wrong passwords", tone: closed.length > 0 ? "danger" : undefined },
        ]}
      />
      {closed.length > 0 && (
        <WorkCard title="Locked out now" count={closed.length} note="It opens by itself. If this person did not try to sign in, change the password">
          <ul className="money-lines">
            {closed.map((l, i) => (
              <li key={l.emailNormalized ?? i}>
                <b>{nameOf(l.emailNormalized)}</b>
                <span>until {stayMoment(l.lockedUntil)}</span>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
      <WorkCard title="The team" count={people.length} aside={<Link href="/dashboard/settings/account-security">My own second step</Link>}>
        <ul className="stays alarms folks">
          {people.map((p) => (
            <li key={p.id}>
              <VillaThumb code={initials(p.fullName)} />
              <div className="who">
                <b>{p.fullName}</b>
                <small>{p.id === me.appUser?.id ? "It is you" : p.roles.map((r) => roleName(r)).join(", ") || p.email}</small>
              </div>
              <p className="said">{p.last ? `Signed in ${stayMoment(p.last.createdAt)}` : p.authLinked ? "No sign-ins on record" : "Has not signed in yet"}</p>
              <StateDot tone={p.factor?.status === "verified" ? "ok" : p.factor ? "warn" : "quiet"}>{p.factor?.status === "verified" ? "Second step is on" : p.factor ? "Did not finish" : "Password only"}</StateDot>
              <div className="acts">{p.factor && <RevokeMfaFactorButton factorId={p.factor.id} />}</div>
            </li>
          ))}
        </ul>
      </WorkCard>
    </div>
  );
}

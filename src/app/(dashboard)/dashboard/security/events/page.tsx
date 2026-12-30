import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { isImportant, isNoise, kindOf, sayEvent, whoIn } from "@/components/security/words";
import { listAppUsers } from "@/features/auth/users-service";
import { requireCabinetAccess } from "@/features/keystone/access";
import { listSecurityEventsForAdmin } from "@/features/security-baseline/mfa-services";
import { baliDate, stayDay, stayMoment } from "@/lib/stay-dates";
import { SecurityHead } from "../_parts";

export const metadata = { title: "Security history" };
export const dynamic = "force-dynamic";

const SHOW = { all: "Everything", important: "Worth knowing", sign: "Sign-ins", step: "Second step" } as const;
type Show = keyof typeof SHOW;

export default async function SecurityHistoryPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { allowed } = await requireCabinetAccess("security");
  if (!allowed) return <CabinetGate cabinet="Security" />;
  const [{ show: asked }, loaded, team] = await Promise.all([searchParams, listSecurityEventsForAdmin(400), listAppUsers()]);
  const show: Show = asked && Object.hasOwn(SHOW, asked) ? (asked as Show) : "all";
  const names = new Map(team.map((u) => [u.id, u.fullName]));
  const events = loaded.filter((e) => !isNoise(e.eventType));
  const shown = events.filter((e) => show === "all" || (show === "important" ? isImportant(e) : kindOf(e.eventType) === show));
  const today = baliDate();
  const days = [...new Set(shown.map((e) => baliDate(new Date(e.createdAt))))];

  return (
    <div className="work">
      <SecurityHead on="/events" title="History" lead="Who signed in, who could not, and what changed in the protection of accounts." />
      {events.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="Nothing here yet">
          The first sign-in of your team appears here.
        </WorkEmpty>
      ) : (
        <WorkCard
          title={SHOW[show]}
          count={shown.length}
          aside={
            <nav className="work-seg" aria-label="What to show">
              {(Object.keys(SHOW) as Show[]).map((k) => (
                <Link key={k} href={k === "all" ? "?" : `?show=${k}`} scroll={false} aria-current={k === show ? "page" : undefined}>
                  {SHOW[k]}
                </Link>
              ))}
            </nav>
          }
        >
          {shown.length === 0 && <p className="case-none">Nothing of this kind happened.</p>}
          {days.map((d) => (
            <section key={d} className="work-group">
              <h3>{d === today ? "Today" : stayDay(d)}</h3>
              <ul className="log">
                {shown
                  .filter((e) => baliDate(new Date(e.createdAt)) === d)
                  .map((e) => {
                    const say = sayEvent(e);
                    return (
                      <li key={e.id}>
                        <time>{stayMoment(e.createdAt).split(", ")[1]}</time>
                        <b>{whoIn(e, names)}</b>
                        <StateDot tone={say.tone}>{say.label}</StateDot>
                        <span>{say.note}</span>
                      </li>
                    );
                  })}
              </ul>
            </section>
          ))}
        </WorkCard>
      )}
    </div>
  );
}

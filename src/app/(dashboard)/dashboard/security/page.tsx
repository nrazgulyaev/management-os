import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { CAMERA_STATE, isImportant, isNoise, sayEvent, whoIn } from "@/components/security/words";
import { listAppUsers } from "@/features/auth/users-service";
import { requireCabinetAccess } from "@/features/keystone/access";
import { listArrivals, listDepartures } from "@/features/front-office/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { summariseRecentLoginAttempts } from "@/features/security-baseline/login-throttle";
import { listSecurityEventsForAdmin } from "@/features/security-baseline/mfa-services";
import { listSecurityCameraDevices } from "@/features/security/services";
import { mapPoolAll } from "@/lib/db/map-pool";
import { loadSecurityCopilotOutputs } from "@/lib/development/server/ai/security-copilot-queries";
import { stayMoment } from "@/lib/stay-dates";
import { HOME, SecurityHead } from "./_parts";

export const metadata = { title: "Security" };
export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  const { allowed } = await requireCabinetAccess("security");
  if (!allowed) return <CabinetGate cabinet="Security" />;
  const now = new Date();
  const [all, events, coming, leaving, reports, signs, team] = await mapPoolAll(
    [
      () => listSecurityCameraDevices(),
      () => listSecurityEventsForAdmin(200),
      () => listArrivals(now, { includeCheckedIn: true }),
      () => listDepartures(now, { desk: true }),
      () => loadSecurityCopilotOutputs({ limit: 1 }).catch(() => []),
      () => summariseRecentLoginAttempts(),
      () => listAppUsers(),
    ] as const,
    4,
  );
  const names = new Map(team.map((u) => [u.id, u.fullName]));
  const cameras = all.filter((c) => c.status !== "archived");
  const dark = cameras.filter((c) => c.status !== "active");
  // The one who leaves goes first: the villa changes hands today.
  const moves = [
    ...leaving.map((g) => ({ ...g, leaves: true, done: g.bookingStatus === "checked_out", people: null as number | null })),
    ...coming.map((g) => ({ ...g, leaves: false, done: g.bookingStatus === "checked_in", people: g.guestsCount })),
  ].sort((x, y) => Number(x.done) - Number(y.done) || (x.villaCode ?? "").localeCompare(y.villaCode ?? ""));
  const news = events.filter((e) => !isNoise(e.eventType) && isImportant(e)).slice(0, 5);
  const report = reports[0];
  const photos = await getVillaHeroUrls([...new Set([...moves, ...dark].flatMap((x) => x.villaId ?? []))]).catch((): Record<string, string> => ({}));

  return (
    <div className="work">
      <SecurityHead on="" title="Security" lead="Who comes to the villas today, which cameras work, and who opens our system." />
      <FigureStrip
        lead={{ label: "Come and leave today", value: moves.length, sub: moves.length === 0 ? "No cars to expect" : `${coming.length} to come, ${leaving.length} to leave` }}
        rest={[
          { label: "Cameras", value: cameras.length, sub: cameras.length === 0 ? "Add the first one" : dark.length > 0 ? `${dark.length} without a picture` : "All of them work", tone: dark.length > 0 ? "warn" : undefined },
          { label: "Signed in today", value: signs.successfulLast24h, sub: "in the last 24 hours" },
          { label: "Could not sign in", value: signs.failedLast24h, sub: signs.activeLocks > 0 ? "Somebody is locked out now" : "in the last 24 hours", tone: signs.activeLocks > 0 ? "danger" : undefined },
        ]}
      />
      {report && (
        <WorkCard title={report.title} note={stayMoment(report.createdAt)} aside={<Link href="/dashboard/ai">All reports</Link>}>
          <blockquote className="wish">{report.summary}</blockquote>
        </WorkCard>
      )}
      <WorkCard title="Who comes and leaves today" count={moves.length} note="Guards see the same list on the phone" aside={<Link href="/dashboard/front-office">Front desk</Link>}>
        {moves.length === 0 ? (
          <p className="case-none">Nobody comes or leaves today.</p>
        ) : (
          <ul className="stays follows">
            {moves.map((g) => (
              <li key={`${g.bookingId}${g.leaves}`} data-past={g.done || undefined}>
                <VillaThumb url={photos[g.villaId]} code={g.villaCode} />
                <div className="who">
                  <Link href={`/dashboard/bookings/${g.bookingId}`}>{g.guestDisplay}</Link>
                  <small>{[g.villaCode, g.people && (g.people === 1 ? "one person" : `${g.people} people`)].filter(Boolean).join(", ")}</small>
                </div>
                <span className="said">{g.leaves ? "Leaves" : "Comes"}</span>
                <StateDot tone={g.done ? "quiet" : "warn"}>{g.done ? (g.leaves ? "Has left" : "Is here") : g.leaves ? "Still in the villa" : "Not here yet"}</StateDot>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
      <div className="work-pair">
        <WorkCard title="Cameras to look at" aside={<Link href={`${HOME}/cameras`}>All cameras</Link>}>
          {dark.length === 0 ? (
            <p className="case-none">{cameras.length === 0 ? "No cameras are on the list yet." : "Every camera shows a picture."}</p>
          ) : (
            <ul className="stays swaps">
              {dark.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <VillaThumb url={c.villaId ? photos[c.villaId] : undefined} code={c.villaCode ?? "All"} />
                  <div className="who">
                    <b>{c.name}</b>
                    <small>{[c.villaCode ?? c.projectName, c.locationLabel].filter(Boolean).join(", ")}</small>
                  </div>
                  <span className="acts">
                    <StateDot tone={CAMERA_STATE[c.status]?.tone ?? "quiet"}>{CAMERA_STATE[c.status]?.label ?? c.status}</StateDot>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
        <WorkCard title="Worth knowing" aside={<Link href={`${HOME}/events`}>The whole history</Link>}>
          {news.length === 0 ? (
            <p className="case-none">Nothing unusual happened with sign-ins.</p>
          ) : (
            <ul className="money-lines">
              {news.map((e) => {
                const say = sayEvent(e);
                return (
                  <li key={e.id}>
                    <b>
                      {say.label}
                      <small>{[whoIn(e, names), say.note].filter(Boolean).join(". ")}</small>
                    </b>
                    <span>{stayMoment(e.createdAt)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      </div>
    </div>
  );
}

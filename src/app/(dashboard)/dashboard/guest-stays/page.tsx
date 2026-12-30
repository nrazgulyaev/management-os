import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { LinksHead } from "@/components/guest-stays/links-head";
import { guestOf, linkState, opened, stayOf } from "@/components/guest-stays/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { countOpenHighSeverityEvents } from "@/features/guest-stays/security";
import { listGuestStayTokens } from "@/features/guest-stays/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Guest links" };
export const dynamic = "force-dynamic";

const LIMIT = 300;
const SHOW = { "": "Working", ended: "Ended", cancelled: "Cancelled" } as const;
type Show = keyof typeof SHOW;

export default async function GuestLinksPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const asked = (await searchParams).show ?? "";
  const show: Show = asked in SHOW ? (asked as Show) : "";
  const ctx = await getCurrentUserContext();
  const safety = hasPermission(ctx, "guest_stay_security.read");
  const [all, alarms] = await Promise.all([listGuestStayTokens({ limit: LIMIT }), safety ? countOpenHighSeverityEvents(24).catch(() => 0) : 0]);
  const today = baliDate();
  const working = all.filter((t) => t.works);
  const used = working.filter((t) => t.accessCount > 0).length;
  const waiting = working.filter((t) => t.accessCount === 0 && t.checkIn !== null && t.checkIn >= today).length;
  const rows =
    show === "cancelled"
      ? all.filter((t) => t.status === "revoked")
      : show === "ended"
        ? all.filter((t) => !t.works && t.status !== "revoked")
        : [...working].sort((a, b) => (a.checkIn ?? "").localeCompare(b.checkIn ?? ""));
  const photos = await getVillaHeroUrls([...new Set(rows.flatMap((t) => t.villaId ?? []))]).catch(() => ({}) as Record<string, string>);

  return (
    <div className="work">
      <LinksHead on="/dashboard/guest-stays" title="Guest links" lead="Every guest gets a personal link to the villa guide, the chat and the door code. You make it on the booking page." safety={safety} />
      {all.length === 0 ? (
        <WorkEmpty
          photo="villa-pool"
          title="No links yet"
          actions={
            <Link className="btn btn-primary" href="/dashboard/bookings">
              Open bookings
            </Link>
          }
        >
          Open a booking and make a link for the guest. It appears here, and you see when the guest opens it.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Guests use their link", value: `${used} of ${working.length}`, share: working.length ? used / working.length : 0, sub: working.length === 0 ? "No link works right now" : "among the links that work now" }}
            rest={[
              { label: "Arrive soon, not opened", value: waiting, sub: waiting ? "remind them before arrival" : "everybody has seen it", tone: waiting ? "warn" : undefined },
              { label: "Opened altogether", value: working.reduce((n, t) => n + t.accessCount, 0), sub: "times, links that work now" },
              ...(safety ? [{ label: "Safety warnings", value: alarms, sub: "in the last 24 hours", tone: alarms ? ("danger" as const) : undefined }] : []),
            ]}
          />
          <WorkCard
            title="Links"
            count={all.length < LIMIT ? rows.length : undefined}
            aside={
              <nav className="work-seg" aria-label="Which links">
                {(Object.keys(SHOW) as Show[]).map((k) => (
                  <Link key={k} href={k ? `?show=${k}` : "?"} scroll={false} aria-current={k === show ? "page" : undefined}>
                    {SHOW[k]}
                  </Link>
                ))}
              </nav>
            }
          >
            {rows.length === 0 ? (
              <p className="case-none">{show === "cancelled" ? "Nobody cancelled a link." : show === "ended" ? "No link has ended yet." : "No link works right now."}</p>
            ) : (
              <ul className="stays alarms offers">
                {rows.map((t) => {
                  const state = linkState(t);
                  const to = t.issuedToEmail ?? t.issuedToPhone;
                  return (
                    <li key={t.id}>
                      <VillaThumb url={t.villaId ? photos[t.villaId] : undefined} code={t.villaCode} />
                      <div className="who">
                        <Link href={`/dashboard/guest-stays/tokens/${t.id}`}>{guestOf(t)}</Link>
                        <small>{stayOf(t)}</small>
                      </div>
                      <div className="said">
                        {opened(t)}
                        <small>{to ? `For ${to}` : "No email or phone, give the code in person"}</small>
                      </div>
                      <StateDot tone={state.tone}>{state.label}</StateDot>
                      <span className="acts at">
                        {t.works ? "Until" : "Ended"} {stayDay((t.revokedAt ?? t.expiresAt).slice(0, 10))}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}

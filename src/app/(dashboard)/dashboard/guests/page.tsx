import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { SourceBadge } from "@/components/ui/source-badge";
import { DbStatusNotice } from "@/components/admin/db-status";
import { guestStays, listGuests } from "@/features/guests/services";
import { canManageEntity } from "@/features/auth/permissions";
import { VipToggle } from "@/components/guests/vip-toggle";
import { GuestsRowActions } from "@/components/guests/guests-row-actions";
import { showDate } from "@/lib/display";
import { initials } from "@/lib/initials";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Guests" };
export const dynamic = "force-dynamic";

const SHOWN = 100;

/** People who stayed or will stay. ?q= looks in name, email and phone. */
export default async function GuestsPage({ searchParams }: { searchParams?: Promise<{ q?: string | string[] }> }) {
  const raw = (await searchParams)?.q;
  const q = ((Array.isArray(raw) ? raw[0] : raw) ?? "").trim();
  const [guests, stays, canManage] = await Promise.all([listGuests(), guestStays(), canManageEntity("guest")]);
  const today = baliDate();

  const needle = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  const found = q
    ? guests.filter((g) => [g.fullName, g.email, g.nationality].some((t) => t?.toLowerCase().includes(needle)) || (digits.length > 3 && [g.phone, g.whatsapp].some((t) => t?.replace(/\D/g, "").includes(digits))))
    : guests;
  const back = guests.filter((g) => (stays.get(g.id)?.count ?? 0) > 1).length;
  const unreachable = guests.filter((g) => !g.email && !g.phone && !g.whatsapp).length;
  const add = canManage ? (
    <Link href="/dashboard/guests/new" className="btn btn-primary">
      Add a guest
    </Link>
  ) : undefined;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="Guests"
        lead="Everyone who stayed with you or has booked."
        actions={
          guests.length > 0 ? (
            <>
              <SourceBadge source={guests[0]!.source} />
              {add}
            </>
          ) : undefined
        }
      />
      <DbStatusNotice />
      {guests.length === 0 ? (
        <WorkEmpty title="Guests appear with their first booking" actions={add}>
          You can also add someone yourself, for example a friend of an owner.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Guests", value: guests.length, sub: `${guests.filter((g) => stays.has(g.id)).length} with a booking` }}
            rest={[
              { label: "Came back", value: back, sub: "Two stays or more" },
              { label: "VIP", value: guests.filter((g) => g.isVip).length, sub: "Front desk sees a reminder" },
              { label: "No contacts", value: unreachable, sub: unreachable > 0 ? "No email and no phone" : "Everyone can be reached", tone: unreachable > 0 ? "warn" : undefined },
            ]}
          />
          <WorkCard
            title={q ? "Found" : "Everyone"}
            count={found.length}
            aside={
              <form method="get" role="search" className="guest-find">
                <input type="search" name="q" defaultValue={q} placeholder="Name, email or phone" aria-label="Find a guest" />
                <button type="submit" className="btn btn-secondary">
                  Find
                </button>
              </form>
            }
          >
            {found.length === 0 ? (
              <p className="case-none">
                Nobody fits. <Link href="/dashboard/guests">Show everyone</Link>
              </p>
            ) : (
              <ul className="stays team guests">
                {found.slice(0, SHOWN).map((g) => {
                  const s = stays.get(g.id);
                  const archived = g.status === "archived";
                  return (
                    <li key={g.id} data-past={archived || undefined}>
                      <span className="face" aria-hidden>
                        {initials(g.fullName)}
                      </span>
                      <div className="who">
                        {canManage && g.source === "db" ? <Link href={`/dashboard/guests/${g.id}`}>{g.fullName}</Link> : <b>{g.fullName}</b>}
                        <small>{archived ? "Archived" : [g.email, g.phone ?? g.whatsapp].filter(Boolean).join(", ") || "No contacts yet"}</small>
                      </div>
                      <div className="when">
                        <b>{s ? `${s.count} ${s.count === 1 ? "stay" : "stays"}` : "No stays"}</b>
                        <small>{[s && `${s.lastCheckIn > today ? "arrives" : "last came"} ${showDate(s.lastCheckIn)}`, g.nationality !== "—" && g.nationality].filter(Boolean).join(", ")}</small>
                      </div>
                      <div className="menu">
                        {canManage && g.source === "db" ? (
                          <>
                            <VipToggle guestId={g.id} initial={g.isVip} />
                            <GuestsRowActions
                              row={{
                                id: g.id,
                                fullName: g.fullName,
                                values: {
                                  fullName: g.fullName,
                                  email: g.email ?? "",
                                  phone: g.phone ?? "",
                                  nationality: g.nationality ?? "",
                                  preferredLanguage: g.preferredLanguage ?? "",
                                  whatsapp: g.whatsapp ?? "",
                                  status: g.status,
                                },
                              }}
                              canWrite={canManage}
                            />
                          </>
                        ) : (
                          g.isVip && <b>VIP</b>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {found.length > SHOWN && <p className="case-none">The first {SHOWN} are shown. Use the search to find the others.</p>}
          </WorkCard>
        </>
      )}
    </div>
  );
}

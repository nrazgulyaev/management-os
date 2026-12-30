import Link from "next/link";
import { StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { lastMessages, listAdminThreads } from "@/features/direct-booking/guest-messages";
import { staysOfHolds } from "@/features/direct-booking/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { stayMoment } from "@/lib/stay-dates";
import { CRUMB, HOME, stayWhen } from "../_rows";

export const metadata = { title: "Messages of direct guests" };
export const dynamic = "force-dynamic";

const TABS = [
  ["open", "Open"],
  ["closed", "Closed"],
  ["archived", "Archive"],
] as const;
type Tab = (typeof TABS)[number][0];

export default async function GuestMessagesInboxPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const asked = (await searchParams).status;
  const status: Tab = TABS.find(([k]) => k === asked)?.[0] ?? "open";
  const organizationId = await requireOrgId();
  const threads = await listAdminThreads({ status });
  const [stays, last] = await Promise.all([staysOfHolds(organizationId, threads.map((t) => t.holdId)), lastMessages(threads.map((t) => t.id))]);
  const photos = await getVillaHeroUrls([...new Set([...stays.values()].map((s) => s.villaId))]).catch((): Record<string, string> => ({}));
  const unread = threads.filter((t) => t.staffUnreadCount > 0).length;

  return (
    <div className="work">
      <WorkHead crumb={CRUMB} title="Messages" lead="What guests write on the page of their direct booking." />
      <WorkCard
        title={TABS.find(([k]) => k === status)![1]}
        count={threads.length || undefined}
        note={unread > 0 ? `${unread} with new messages` : undefined}
        aside={
          <nav className="work-seg" aria-label="Which talks">
            {TABS.map(([key, label]) => (
              <Link key={key} href={`${HOME}/messages?status=${key}`} aria-current={key === status ? "page" : undefined}>
                {label}
              </Link>
            ))}
          </nav>
        }
      >
        {threads.length === 0 ? (
          status === "open" ? (
            <WorkEmpty photo="villa-courtyard" title="No open talks">
              A guest can write to you from the page of the booking. The talk appears here.
            </WorkEmpty>
          ) : (
            <p className="case-none">Nothing here.</p>
          )
        ) : (
          <ul className="stays letters">
            {threads.map((t) => {
              const s = t.holdId ? stays.get(t.holdId) : undefined;
              const m = last.get(t.id);
              return (
                <li key={t.id} data-new={t.staffUnreadCount > 0 || undefined}>
                  <VillaThumb url={s && photos[s.villaId]} code={s?.code ?? null} />
                  <div className="who">
                    <Link href={`${HOME}/messages/${t.id}`}>{s?.guest ?? "Guest without a name"}</Link>
                    <small>{s ? `${s.villa}, ${stayWhen(s)}` : "The stay was not found"}</small>
                  </div>
                  <p>{m ? `${m.from === "staff" ? "You: " : ""}${m.text}` : "No messages yet"}</p>
                  <div className="end">
                    {t.staffUnreadCount > 0 && <StateDot tone="danger">{t.staffUnreadCount} new</StateDot>}
                    <small>{t.lastMessageAt ? stayMoment(t.lastMessageAt) : ""}</small>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}

import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { changes, did, pageOf, thing } from "@/components/audit/words";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { listAuditEvents, type AuditRow } from "@/features/audit/services";
import { requireCabinetAccess } from "@/features/keystone/access";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata = { title: "Who did what" };
export const dynamic = "force-dynamic";

const LIMIT = 200;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" });

type Line = AuditRow & { times: number };

/** The same step by the same person again and again is one line with a count. */
function byDay(events: AuditRow[]): [string, Line[]][] {
  const days = new Map<string, Line[]>();
  for (const e of events) {
    const day = baliDate(new Date(e.createdAt));
    const lines = days.get(day) ?? [];
    if (!days.has(day)) days.set(day, lines);
    const last = lines.at(-1);
    if (last && last.action === e.action && last.entityType === e.entityType && last.actorUserId === e.actorUserId) last.times++;
    else lines.push({ ...e, times: 1 });
  }
  return [...days];
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ who?: string }> }) {
  const { allowed } = await requireCabinetAccess("audit");
  if (!allowed) return <CabinetGate cabinet="Audit log" />;
  const { who } = await searchParams;
  const all = await listAuditEvents({ limit: LIMIT });
  const events = who === "people" ? all.filter((e) => e.actorName) : who === "system" ? all.filter((e) => !e.actorName) : all;
  const today = baliDate();
  const people = new Map<string, number>();
  for (const e of all) if (e.actorName) people.set(e.actorName, (people.get(e.actorName) ?? 0) + 1);
  const busiest = [...people].sort((a, b) => b[1] - a[1])[0];

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Who did what" lead="Every change in bookings, money, villas and access. Nobody can edit or delete these records." />
      <DbStatusNotice />
      {all.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No records yet">
          The first change anybody makes appears here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Changes today", value: all.filter((e) => baliDate(new Date(e.createdAt)) === today).length, sub: all.length === LIMIT ? `the last ${LIMIT} are below` : `${all.length} in all` }}
            rest={[
              { label: "People", value: people.size, sub: busiest && `${busiest[0]} most of all` },
              { label: "Money", value: all.filter((e) => /finance|payout|statement|expense|payment|fee/.test(e.action + e.entityType)).length, sub: "changes in finance" },
              { label: "By the system", value: all.filter((e) => !e.actorName).length },
            ]}
          />
          <nav className="work-seg site-seg" aria-label="Whose changes">
            {[
              [undefined, "All"],
              ["people", "People"],
              ["system", "The system"],
            ].map(([k, label]) => (
              <Link key={label} href={k ? `/dashboard/audit?who=${k}` : "/dashboard/audit"} aria-current={(who === "people" || who === "system" ? who : undefined) === k ? "page" : undefined}>
                {label}
              </Link>
            ))}
          </nav>
          {events.length === 0 && <p className="case-none">Nothing like this in the last records.</p>}
          {byDay(events).map(([day, lines]) => (
            <WorkCard key={day} title={day === today ? "Today" : stayDay(day)}>
              <ul className="stays runs done-by">
                {lines.map((e) => {
                  const page = pageOf(e.entityType, e.entityId);
                  return (
                    <li key={e.id}>
                      <div className="who">
                        <b>{e.actorName ?? "The system"}</b>
                      </div>
                      <div className="said">
                        {did(e.action)}: {page ? <Link href={page}>{thing(e.entityType).toLowerCase()}</Link> : thing(e.entityType).toLowerCase()}
                        <small>{e.times === 1 && changes(e.before, e.after)}</small>
                      </div>
                      <span className="at">{e.times > 1 && `${e.times} times`}</span>
                      <span className="at">{clock(e.createdAt)}</span>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          ))}
          <WorkLinks
            label="Next to it"
            links={[
              { href: "/dashboard/security/auth", label: "Who signs in" },
              { href: "/dashboard/settings/team", label: "Team" },
            ]}
          />
        </>
      )}
    </div>
  );
}

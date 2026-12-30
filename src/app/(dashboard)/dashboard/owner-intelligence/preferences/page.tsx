import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { getDb } from "@/lib/db/client";
import { ownerCalendarPreferences } from "@/lib/db/schema/owner-intelligence";
import { owners } from "@/lib/db/schema/ownership";

export const metadata = { title: "What owners chose to see" };
export const dynamic = "force-dynamic";

const SEES = [
  ["showGuestNames", "Guest names"],
  ["showGuestCountry", "Guest's country"],
  ["showChannelLabels", "Where the booking came from"],
  ["showMaintenanceDetails", "Repair details"],
] as const;
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("");

export default async function WhatOwnersSeePage() {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const organizationId = await requireOrgId();
  const db = getDb();
  const rows = db
    ? await db
        .select({ id: owners.id, name: owners.displayName, pref: ownerCalendarPreferences })
        .from(owners)
        .leftJoin(ownerCalendarPreferences, eq(ownerCalendarPreferences.ownerId, owners.id))
        .where(eq(owners.organizationId, organizationId))
        .orderBy(asc(owners.displayName))
        .limit(200)
    : [];
  const changed = rows.filter((r) => r.pref);
  const same = rows.filter((r) => !r.pref);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/owner-intelligence", label: "Owner insights" }}
        title="What owners chose to see"
        lead="Owners decide this themselves in their cabinet, on the calendar page. Here you can only look."
        actions={
          <Link href="/dashboard/owner-intelligence/calendar" className="btn btn-primary">
            Open their calendar
          </Link>
        }
      />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No owners yet" actions={<Link href="/dashboard/owners" className="btn btn-primary">Add an owner</Link>}>
          Once owners sign in to their cabinet, you see here what each of them wants on the calendar.
        </WorkEmpty>
      ) : (
        <>
          {changed.length > 0 && (
            <WorkCard title="Changed something" count={changed.length}>
              <ul className="stays chose">
                {changed.map(({ id, name, pref }) => (
                  <li key={id}>
                    <i className="face" aria-hidden>
                      {initials(name)}
                    </i>
                    <div className="who">
                      <Link href={`/dashboard/owners/${id}`}>{name}</Link>
                      <small>Sums in {pref!.defaultCurrency}</small>
                    </div>
                    <ul className="chips">
                      {SEES.map(([key, label]) => (
                        <li key={key} data-off={!pref![key] || undefined}>
                          {pref![key] ? label : `${label}: hidden`}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
          {same.length > 0 && (
            <WorkCard title={changed.length > 0 ? "Everyone else sees everything" : "Every owner sees everything"} count={same.length} note="Guest names, countries, where a booking came from and repair details">
              <ul className="chips names">
                {same.map(({ id, name }) => (
                  <li key={id}>
                    <Link href={`/dashboard/owners/${id}`}>{name}</Link>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}

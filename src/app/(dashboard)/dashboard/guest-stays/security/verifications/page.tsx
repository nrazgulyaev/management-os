import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { LinksHead } from "@/components/guest-stays/links-head";
import { CODE_STATE, CODE_WAY, guestOf } from "@/components/guest-stays/words";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb } from "@/lib/db/client";
import { bookings, guests } from "@/lib/db/schema/bookings";
import { guestStayTokenVerifications } from "@/lib/db/schema/guest-stay-security";
import { guestStayTokens } from "@/lib/db/schema/guest-stays";
import { villas } from "@/lib/db/schema/projects";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Entry codes" };
export const dynamic = "force-dynamic";

const LIMIT = 200;

export default async function EntryCodesPage() {
  const db = getDb();
  const organizationId = await requireOrgId();
  const rows = db
    ? await db
        .select({ v: guestStayTokenVerifications, bookingCode: bookings.bookingCode, guestName: guests.fullName, villaCode: villas.unitCode })
        .from(guestStayTokenVerifications)
        .innerJoin(guestStayTokens, eq(guestStayTokens.id, guestStayTokenVerifications.guestStayTokenId))
        .leftJoin(bookings, eq(bookings.id, guestStayTokens.bookingId))
        .leftJoin(guests, eq(guests.id, bookings.guestId))
        .leftJoin(villas, eq(villas.id, bookings.villaId))
        .where(eq(guestStayTokens.organizationId, organizationId))
        .orderBy(desc(guestStayTokenVerifications.createdAt))
        .limit(LIMIT)
    : [];

  return (
    <div className="work">
      <LinksHead on="/dashboard/guest-stays/security/verifications" title="Entry codes" lead="On the first visit the guest enters a code of six digits. It lasts 10 minutes and allows 5 tries." safety />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="No codes yet">
          When a guest opens their link for the first time, the code sent to them appears here.
        </WorkEmpty>
      ) : (
        <WorkCard title="Codes" count={rows.length < LIMIT ? rows.length : undefined} note={rows.length === LIMIT ? `The last ${LIMIT}` : undefined}>
          <ul className="stays runs">
            {rows.map(({ v, ...r }) => {
              // A waiting code whose ten minutes are over is only closed on the guest's next try.
              const state = CODE_STATE[v.status === "pending" && v.expiresAt < new Date() ? "expired" : v.status] ?? CODE_STATE.expired!;
              return (
                <li key={v.id}>
                  <div className="who">
                    <Link href={`/dashboard/guest-stays/tokens/${v.guestStayTokenId}`}>{guestOf(r)}</Link>
                    <small>{r.villaCode}</small>
                  </div>
                  <div className="said">
                    {[CODE_WAY[v.channel], v.recipientMasked].filter(Boolean).join(", ")}
                    <small>{v.attempts === 0 ? "No wrong tries" : `${v.attempts} of ${v.maxAttempts} tries used`}</small>
                  </div>
                  <StateDot tone={state.tone}>{state.label}</StateDot>
                  <span className="at">{stayMoment(v.createdAt)}</span>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
